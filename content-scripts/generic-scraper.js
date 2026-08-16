// Wait for mascot to initialize
setTimeout(() => {
  if (!window.mascot) return;

  const processedElements = new WeakSet(); // one-shot gate: has /score(-image) already fired for this element
  const observedElements = new Set();
  const observedImages = new Set();
  const scoredImageUrls = new Set();

  // Must match server/index.py's own thresholds -- kept here too since the
  // client needs them to compute severity, not just the pass/fail boolean.
  const THRESHOLDS = { toxicity: 0.6, misinformation: 0.5, 'ai-media': 0.7 };

  // How long something has to stay on screen, continuously, before it's
  // eligible for scoring -- a fast scroll (feed flicking past) shouldn't
  // trigger a peek at all, only actually pausing on content should. Each
  // element gets its own pending timer the moment it becomes visible; if it
  // scrolls back off before the timer fires, the timer is cancelled and it's
  // never added as a candidate, same as if it had never been seen.
  const DWELL_MS = 2000;
  const textDwellTimers = new Map(); // element -> pending setTimeout id
  const imageDwellTimers = new Map();

  // Flat and deliberately redundant -- every matching element is scored
  // independently (a post's container AND its inner paragraphs all get their
  // own /score call), same granularity as before the "one alert per post"
  // pass. That precision matters: a toxic sentence diluted inside a longer
  // post's combined text can score below threshold even when the sentence
  // alone wouldn't. What changed instead is *where the alert/border ends up*
  // -- see AGGREGATION_SELECTORS below.
  //
  // Layered signals, strongest first:
  //  - bare <article> / role="article"/"listitem": real semantic HTML.
  //  - schema.org/RDFa microdata (property="schema:articleBody",
  //    itemprop="articleBody"/"commentText", itemtype/typeof "...Posting"/
  //    "...Comment"): a standards-based, machine-readable "this IS the post
  //    body" signal sites add for SEO/rich-snippets -- e.g. Reddit's actual
  //    markup (<div id="t3_xxx-post-rtjson-content" property="schema:articleBody">)
  //    carries exactly this, more reliable than guessing at naming conventions.
  //  - data-testid, a near-universal React Testing Library convention that
  //    tends to survive CSS refactors/minification better than class names.
  //  - class/id substring matching, case-insensitive ("i" flag) so PascalCase
  //    component names (CSS Modules/styled-components, e.g. "PostCard_root")
  //    aren't missed by a lowercase-only match.
  const SCORING_SELECTORS = [
    'article',
    '[role="article"]',
    '[role="listitem"]',
    '[property*="articleBody" i]', '[itemprop*="articleBody" i]',
    '[property*="commentText" i]', '[itemprop*="commentText" i]',
    '[itemtype*="Posting" i]', '[itemtype*="Comment" i]',
    '[typeof*="Posting" i]', '[typeof*="Comment" i]',
    '[data-testid*="post" i]', '[data-testid*="comment" i]',
    '[class*="message" i]', '[id*="message" i]',
    '[class*="post" i]', '[id*="post" i]',
    '[class*="comment" i]', '[id*="comment" i]',
    '[class*="feed" i]', '[id*="feed" i]',
    'p, div[style*="text"]'
  ].join(',');

  // Real "one block of content" boundaries only -- deliberately excludes the
  // <p>/div fallback (a paragraph isn't its own block) and feed (a feed
  // wrapper is a LIST of posts, not one post). Used only to resolve "which
  // post does this flagged element belong to" so a paragraph-level trigger
  // borders the whole post/comment instead of just that fragment, and so
  // multiple triggers within the same post collapse into one alert.
  const AGGREGATION_SELECTORS = [
    'article',
    '[role="article"]',
    '[role="listitem"]',
    '[property*="articleBody" i]', '[itemprop*="articleBody" i]',
    '[property*="commentText" i]', '[itemprop*="commentText" i]',
    '[itemtype*="Posting" i]', '[itemtype*="Comment" i]',
    '[typeof*="Posting" i]', '[typeof*="Comment" i]',
    '[data-testid*="post" i]', '[data-testid*="comment" i]',
    '[class*="message" i]', '[id*="message" i]',
    '[class*="post" i]', '[id*="post" i]',
    '[class*="comment" i]', '[id*="comment" i]',
  ].join(',');

  // Excludes navigation/sidebar/header/footer chrome. This matters because
  // SCORING_SELECTORS' class/id substring matching can't tell a real post
  // from a "Related Posts" sidebar widget, a comment-count badge, or an RSS
  // "feed" link -- all commonly contain "post"/"comment"/"feed" in their
  // class/id despite being pure UI chrome, not user content. Landmark roles
  // and semantic tags are a standard, much more reliable "not main content"
  // signal than guessing at more class-name exclusions.
  const NON_CONTENT_SELECTOR = 'nav, aside, header, footer, [role="navigation"], [role="complementary"], [role="banner"], [role="contentinfo"]';

  // Post/comment element -> { text, textSignals, imageResults: Map<img, signal|null|undefined>, timeoutId }
  // undefined = still waiting on that image, null = resolved but not flagged.
  const pendingPosts = new Map();

  // A custom-element tag name that itself says "post" or "comment" (e.g.
  // Reddit's <shreddit-post>, <shreddit-comment>) is a stronger, more
  // specific "this is one distinct item" signal than an attribute match --
  // it's the actual per-instance component boundary the site itself uses,
  // not a guess from a class/id string. Custom element names always contain
  // a hyphen per the Web Components spec, so this can't accidentally fire on
  // a built-in tag.
  function isDistinctItemTag(el) {
    if (el.nodeType !== Node.ELEMENT_NODE) return false;
    const tag = el.tagName.toLowerCase();
    return tag.includes('-') && (tag.includes('post') || tag.includes('comment'));
  }

  // True when childTag is a sub-component of rootTag under the same
  // web-component naming convention findContentAncestor climbs through
  // (e.g. "shreddit-post-text-body" is a sub-component of "shreddit-post").
  // Used to tell "a legitimate part of the same item" (descend into it
  // normally) apart from "a genuinely different nested item" (a reply
  // inside a comment, tagged identically to its parent -- exclude it).
  function isSubComponentTag(childTag, rootTag) {
    return childTag.startsWith(rootTag + '-');
  }

  // Finds the boundary for "which post/comment does this belong to".
  // Prefers a distinct-item tag match, and keeps climbing PAST one only
  // while each further ancestor's tag is a strict prefix-extension of the
  // current match (e.g. <shreddit-post-text-body> -> <shreddit-post>: the
  // sub-component's name literally starts with the more general one's name
  // plus "-", a common web-component naming convention) -- this is what lets
  // a post's title get included even though it's only a SIBLING of the body
  // (both connected to <shreddit-post> via slot assignment, not nesting),
  // since no attribute-based match ever covers both, and it stops short of
  // the actual top-level tag if it climbed straight to the first "post"/
  // "comment"-ish tag it found (a sub-component, not the item itself).
  // Climbing stops the moment that prefix relationship breaks -- in
  // particular, climbing from one <shreddit-comment> into an ANCESTOR
  // <shreddit-comment> (the exact same tag, a different comment higher in
  // the thread) does not extend it, so nested replies are never merged into
  // their parent comment's boundary. If no tag match is found at all while
  // climbing to the top, falls back to the NEAREST AGGREGATION_SELECTORS
  // match instead of continuing to climb past it -- verified against real
  // markup that climbing THROUGH nested attribute-only matches
  // (recursively-nested role="article" reply threads, where every reply
  // matches the same selector as its parent) drags in an entire comment
  // thread instead of stopping at the one comment that actually triggered.
  // Also crosses shadow root boundaries (continuing from shadowRoot.host
  // once the top of a shadow tree is reached).
  function findContentAncestor(el) {
    let node = el;
    let nearestAttributeMatch = null;
    let tagMatch = null;
    while (node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (isDistinctItemTag(node)) {
          if (!tagMatch) {
            tagMatch = node;
          } else {
            const innerTag = tagMatch.tagName.toLowerCase();
            const outerTag = node.tagName.toLowerCase();
            if (innerTag.startsWith(outerTag + '-')) tagMatch = node;
            else break;
          }
        } else if (!tagMatch && !nearestAttributeMatch && node.matches(AGGREGATION_SELECTORS)) {
          nearestAttributeMatch = node;
        }
      }
      if (node.parentElement) {
        node = node.parentElement;
      } else {
        const root = node.getRootNode();
        node = (root instanceof ShadowRoot) ? root.host : null;
      }
    }
    return tagMatch || nearestAttributeMatch;
  }

  // True when node is a genuinely different nested item relative to the
  // walk's root (a reply nested inside its parent comment, tagged
  // identically -- exclude it), as opposed to a legitimate sub-component of
  // the SAME item (e.g. <shreddit-post-text-body> inside <shreddit-post> --
  // descend into it normally, since it's part of what we're aggregating).
  function isGenuineNestedItem(node, rootTag) {
    if (!isDistinctItemTag(node)) return false;
    if (!rootTag) return true;
    return !isSubComponentTag(node.tagName.toLowerCase(), rootTag);
  }

  // Collects direct text from every element within el, instead of trying to
  // blocklist non-content elements one type at a time (that approach kept
  // missing categories of chrome -- vote/comment-count buttons, then
  // <script> bundle-loader contents, then still more) or allowlisting only
  // <p>/<h1>-<h6> (real markup rarely sticks to semantic tags -- Twitter-
  // style divs/spans, Reddit's <div class="md"> -- so that came back empty
  // for most sites and fell through to the narrower postText fallback).
  // Walking every element and taking each one's own direct text (not
  // innerText/textContent, which would re-collect the same text once per
  // ancestor) naturally covers any tag as long as it actually carries text.
  // Also descends into open shadow roots (plain .textContent/.querySelectorAll
  // don't), and excludes any genuinely different nested item (see
  // isGenuineNestedItem) -- e.g. a comment's own text shouldn't include a
  // reply's, even though the reply is a literal DOM descendant purely for
  // thread-rendering purposes. script/style/noscript/template are excluded
  // outright -- their "text" is code/markup, never something a reader sees.
  const NON_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'template']);

  function contentText(el) {
    const rootTag = el.nodeType === Node.ELEMENT_NODE ? el.tagName.toLowerCase() : '';
    const parts = [];
    const walk = (node, isRoot) => {
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (!isRoot && isGenuineNestedItem(node, rootTag)) return;
      if (NON_TEXT_TAGS.has(node.tagName.toLowerCase())) return;
      // Direct text nodes only -- descendants are walked separately below,
      // so this collects each bit of text exactly once instead of every
      // ancestor re-grabbing the same text via innerText/textContent.
      let direct = '';
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) direct += child.textContent;
      }
      direct = direct.trim();
      if (direct) parts.push(direct);
      if (node.shadowRoot) Array.from(node.shadowRoot.children).forEach(n => walk(n, false));
      Array.from(node.children).forEach(n => walk(n, false));
    };
    walk(el, true);
    return parts.join(' ');
  }

  // Like el.querySelectorAll(selector), but shadow-root-aware and excludes
  // genuinely different nested item subtrees, same reasoning as
  // contentText -- an image inside a nested reply shouldn't be treated
  // as part of the parent comment's own content.
  function shadowAwareQueryAll(el, selector) {
    const rootTag = el.nodeType === Node.ELEMENT_NODE ? el.tagName.toLowerCase() : '';
    const results = [];
    const walk = (node, isRoot) => {
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (!isRoot && isGenuineNestedItem(node, rootTag)) return;
      if (node.matches(selector)) results.push(node);
      if (node.shadowRoot) Array.from(node.shadowRoot.children).forEach(n => walk(n, false));
      Array.from(node.children).forEach(n => walk(n, false));
    };
    walk(el, true);
    return results;
  }

  // Ratio of anchor-wrapped text to total text -- high density means the
  // block is mostly links (nav menus, "Related posts" lists, footers), a
  // name-independent chrome signal borrowed from Readability.js's core
  // technique (not the library itself -- it's built for single-article pages
  // and doesn't support shadow DOM, both a mismatch for a multi-post feed
  // scraper). Chrome doesn't always carry a landmark tag or a post/comment-ish
  // class name for NON_CONTENT_SELECTOR to catch by name alone.
  function linkDensity(el) {
    const totalLength = (el.textContent || '').trim().length;
    if (totalLength === 0) return 0;
    let linkLength = 0;
    el.querySelectorAll('a').forEach(a => { linkLength += (a.textContent || '').trim().length; });
    return linkLength / totalLength;
  }

  // Once a target (post/comment, or a bare element with no wrapping one) has
  // produced or is producing an alert, nothing else scored within it should
  // start a second one -- e.g. paragraph 2 triggering after paragraph 1
  // already opened (or finished) an alert for the same post.
  const alertedOrPendingTargets = new WeakSet();

  function isProfileImage(img) {
    const keywords = /avatar|profile[-_]?pic|profile[-_]?photo|user[-_]?photo|user[-_]?pic|\bpfp\b|headshot/i;
    if (keywords.test(img.alt || '') || keywords.test(img.className || '') || keywords.test(img.id || '')) {
      return true;
    }

    // Circular + roughly square is the near-universal visual convention for
    // avatars/profile pictures across social sites, regardless of naming.
    const style = getComputedStyle(img);
    const isCircular = style.borderRadius.includes('%')
      ? parseFloat(style.borderRadius) >= 40
      : parseFloat(style.borderRadius) >= Math.min(img.offsetWidth, img.offsetHeight) * 0.4;
    const aspect = img.naturalWidth / img.naturalHeight;
    if (isCircular && aspect > 0.8 && aspect < 1.25) return true;

    // Linked to what looks like a user/profile page -- common wrapper
    // pattern for avatars even when the image itself isn't labeled.
    const link = img.closest('a[href]');
    if (link && /\/(user|users|profile|people|u|author|in)\//i.test(link.href)) return true;

    return false;
  }

  function isQualifyingImage(img) {
    if (img.src.startsWith('data:')) return false;
    if (img.naturalWidth < 150 || img.naturalHeight < 150) return false;
    if (isProfileImage(img)) return false;
    return true;
  }

  function textSignals(scoreResponse) {
    const signals = [];
    if (typeof scoreResponse.toxicity === 'number' && scoreResponse.toxicity > THRESHOLDS.toxicity) {
      signals.push({
        type: 'toxicity',
        message: `Toxicity detected`,
        score: scoreResponse.toxicity,
        threshold: THRESHOLDS.toxicity,
      });
    }
    if (typeof scoreResponse.misinformation === 'number' && scoreResponse.misinformation > THRESHOLDS.misinformation) {
      signals.push({
        type: 'misinformation',
        message: `Potential misinformation`,
        score: scoreResponse.misinformation,
        threshold: THRESHOLDS.misinformation,
      });
    }
    return signals;
  }

  function imageSignal(scoreImageResponse, imageUrl) {
    if (!scoreImageResponse || !scoreImageResponse.isAiGenerated) return null;
    const confidence = scoreImageResponse.confidence || 0;
    return {
      type: 'ai-media',
      message: `Possible AI-generated media detected`,
      score: confidence,
      threshold: THRESHOLDS['ai-media'],
      // Carried through to mascot.js's reverse-image-search button -- kept
      // on the signal itself (not just entry.text) so it survives the
      // combined-with-text/multi case too, where entry.text is the post's
      // TEXT context, not the image URL.
      imageUrl,
    };
  }

  // True from the moment a candidate is picked to score until it's fully
  // resolved (shown, rejected, or its post-level aggregation finalizes).
  // scoreVisibleNow() only ever has ONE candidate in flight at a time -- no
  // pre-built backlog, so every reveal after a dismiss means a fresh request
  // just went out, not an already-known result appearing instantly.
  let scoringInFlight = false;

  // Finalizes a post's combined flag once everything it's waiting on has
  // resolved (or the safety timeout fires) -- called at most once per post.
  function finalizePost(target) {
    const pending = pendingPosts.get(target);
    if (!pending) return;
    pendingPosts.delete(target);
    clearTimeout(pending.timeoutId);

    const signals = [...pending.textSignals];

    // Multi-image aggregation: OR, not average -- if any correlated image is
    // AI-generated, the whole post gets one ai-media signal, using whichever
    // image was flagged with the highest confidence for the message.
    const imageSignals = Array.from(pending.imageResults.values()).filter(Boolean);
    if (imageSignals.length) {
      signals.push(imageSignals.reduce((a, b) => (b.score > a.score ? b : a)));
    }

    scoringInFlight = false;
    if (signals.length) {
      window.mascot.enqueue({ element: target, text: pending.text, signals });
    } else {
      scoreVisibleNow();
    }
  }

  // Currently on-screen elements that haven't been scored yet. This is the
  // source of truth scoreVisibleNow() reads from -- kept up to date on every
  // enter/exit regardless of whether the mascot is busy, so that whenever it
  // does go idle, "what's on screen right now" is answerable immediately
  // without waiting for a fresh intersection event.
  const visibleTextCandidates = new Set();
  const visibleImageCandidates = new Set();

  function isMascotIdle() {
    return !window.mascot.container.classList.contains('peeking');
  }

  // Only ever called as the one currently-in-flight candidate (scoringInFlight
  // is already true and stays true) -- releases the lock and tries the next
  // candidate wherever this one turns out not to need anything further.
  function scoreTextElement(el) {
    processedElements.add(el);
    visibleTextCandidates.delete(el);

    const text = el.textContent || '';
    if (text.length <= 25 || text.match(/\b(you|your|my profile|i posted)\b/i)) {
      scoringInFlight = false;
      scoreVisibleNow();
      return;
    }

    const postText = text.substring(0, 500);
    console.log('[Peekat] SCORED TEXT:', postText);

    chrome.runtime.sendMessage({
      action: 'scoreText',
      text: postText
    }, (response) => {
      if (!response) {
        scoringInFlight = false;
        scoreVisibleNow();
        return;
      }
      const signals = textSignals(response);

      if (!signals.length) {
        scoringInFlight = false;
        scoreVisibleNow();
        return;
      }

      // This element triggered -- resolve to its nearest enclosing
      // post/comment (see findContentAncestor above). If nothing matches at
      // all (sites with no semantic naming, e.g. hashed CSS-in-JS classes),
      // fall back to the immediate parent rather than the fragment itself --
      // sibling paragraphs sharing one parent still collapse into one block
      // that way, instead of each becoming its own paragraph-level alert.
      const target = findContentAncestor(el) || el.parentElement || el;

      if (alertedOrPendingTargets.has(target)) {
        // This block already has an alert in progress or shown (from a
        // sibling paragraph, or the post container itself) -- don't open a
        // second one.
        scoringInFlight = false;
        scoreVisibleNow();
        return;
      }
      alertedOrPendingTargets.add(target);

      // The /verdict claim/finding needs the WHOLE block as context, not
      // just whichever single paragraph happened to trigger the score --
      // el.textContent alone (used for /score above, deliberately kept
      // narrow for detection sensitivity) would starve Ollama of context
      // and produce a thin, one-sentence claim/finding.
      // Falls back to contentText(el) -- still paragraph-filtered, just
      // scoped to the originally-triggering element -- before ever touching
      // raw postText, so an empty extraction from target can't silently
      // regress into the same chrome-leak this whole thing was fixing.
      const contextText = (contentText(target) || contentText(el) || postText).trim().substring(0, 500);

      // Images anywhere in the whole block, not just this specific element
      // -- a caption paragraph triggering should still pick up a photo
      // attached elsewhere in the same post.
      const images = shadowAwareQueryAll(target, 'img')
        .filter(isQualifyingImage)
        .filter(img => {
          const src = img.currentSrc || img.src;
          return src && !scoredImageUrls.has(src);
        });

      if (!images.length) {
        scoringInFlight = false;
        window.mascot.enqueue({ element: target, text: contextText, signals });
        return;
      }

      // Wait for text + every currently-present qualifying image before
      // deciding, so a toxic-caption-plus-AI-image post becomes one combined
      // alert instead of two. Lock stays held (this is still the same one
      // in-flight candidate, not a new one) until finalizePost() runs.
      const pending = {
        text: contextText,
        textSignals: signals,
        imageResults: new Map(images.map(img => [img, undefined])),
        timeoutId: null,
      };
      pendingPosts.set(target, pending);
      // Safety net: an image lower in a tall post may not have scrolled
      // into view yet to trigger its own scoring -- don't wait forever.
      pending.timeoutId = setTimeout(() => finalizePost(target), 3000);

      images.forEach(img => {
        if (!observedImages.has(img)) {
          observedImages.add(img);
          imageObserver.observe(img);
        }
        // Score directly, bypassing the one-at-a-time gate -- this is part
        // of finishing the SAME candidate already committed to above, not a
        // new/separate one, so it doesn't own the lock (isTopLevel: false).
        scoreImageElement(img, false);
      });
    });
  }

  // isTopLevel: true when scoreVisibleNow() picked this image directly as
  // the one in-flight candidate (owns the lock, must release it on every
  // exit path); false when it's being scored as part of finishing a text
  // candidate's post-level aggregation (lock is released by finalizePost()
  // instead, not here).
  function scoreImageElement(img, isTopLevel) {
    processedElements.add(img);
    visibleImageCandidates.delete(img);

    const releaseIfTopLevel = (flagged) => {
      if (!isTopLevel) return;
      scoringInFlight = false;
      if (!flagged) scoreVisibleNow();
    };

    const src = img.currentSrc || img.src;
    if (!src || scoredImageUrls.has(src)) { releaseIfTopLevel(false); return; }
    scoredImageUrls.add(src);

    chrome.runtime.sendMessage({
      action: 'scoreImage',
      imageUrl: src
    }, (response) => {
      const signal = imageSignal(response, src);
      // Same target (and same parent-fallback) a triggering text element in
      // this block would resolve to -- so an image scored on its own turn
      // still lines up with (or opens) the same one alert.
      const target = findContentAncestor(img) || img.parentElement || img;
      const pending = pendingPosts.get(target);

      if (pending && pending.imageResults.has(img)) {
        pending.imageResults.set(img, signal);
        const allResolved = Array.from(pending.imageResults.values()).every(v => v !== undefined);
        if (allResolved) finalizePost(target); // finalizePost releases the lock itself
        releaseIfTopLevel(false);
        return;
      }

      if (!signal) { releaseIfTopLevel(false); return; }

      if (alertedOrPendingTargets.has(target)) { releaseIfTopLevel(false); return; }
      alertedOrPendingTargets.add(target);

      window.mascot.enqueue({ element: target, text: src, signals: [signal] });
      releaseIfTopLevel(true);
    });
  }

  // Fully lazy AND one-at-a-time: only ever scores a single candidate, only
  // while the mascot has nothing to show, only from what's on screen RIGHT
  // NOW. No background pre-scoring while a peek is up, and no pre-built
  // backlog either -- every reveal means a fresh server round-trip just
  // happened, so there's always a real exit/gap while it's asked.
  function scoreVisibleNow() {
    if (scoringInFlight || !isMascotIdle()) return;

    for (const el of visibleTextCandidates) {
      if (!el.isConnected) { visibleTextCandidates.delete(el); continue; } // removed by the page (e.g. infinite scroll) while waiting its turn
      scoringInFlight = true;
      scoreTextElement(el);
      return;
    }
    for (const img of visibleImageCandidates) {
      if (!img.isConnected) { visibleImageCandidates.delete(img); continue; }
      scoringInFlight = true;
      scoreImageElement(img, true);
      return;
    }
  }
  window.sgScoreVisible = scoreVisibleNow; // mascot.js calls this the moment it goes idle

  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      // Keep reporting visibility for as long as this element is observed,
      // not just the first time -- the queue needs to know when something
      // scrolls on/off screen even after it's already been scored.
      window.mascot.setElementVisibility(entry.target, entry.isIntersecting);

      if (processedElements.has(entry.target)) return;

      if (entry.isIntersecting) {
        if (textDwellTimers.has(entry.target)) return; // already counting down
        const el = entry.target;
        textDwellTimers.set(el, setTimeout(() => {
          textDwellTimers.delete(el);
          visibleTextCandidates.add(el);
          scoreVisibleNow();
        }, DWELL_MS));
      } else {
        const timerId = textDwellTimers.get(entry.target);
        if (timerId) { clearTimeout(timerId); textDwellTimers.delete(entry.target); }
        visibleTextCandidates.delete(entry.target);
      }
    });
    scoreVisibleNow();
  }, { rootMargin: '0px' });

  const imageObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      window.mascot.setElementVisibility(entry.target, entry.isIntersecting);

      if (processedElements.has(entry.target)) return;

      if (entry.isIntersecting) {
        if (imageDwellTimers.has(entry.target)) return;
        const img = entry.target;
        imageDwellTimers.set(img, setTimeout(() => {
          imageDwellTimers.delete(img);
          visibleImageCandidates.add(img);
          scoreVisibleNow();
        }, DWELL_MS));
      } else {
        const timerId = imageDwellTimers.get(entry.target);
        if (timerId) { clearTimeout(timerId); imageDwellTimers.delete(entry.target); }
        visibleImageCandidates.delete(entry.target);
      }
    });
    scoreVisibleNow();
  }, { rootMargin: '0px' });

  // Observe images -- skips icons/avatars (too small), data: URIs (not a
  // fetchable URL for the server to re-download and classify), and anything
  // inside nav/sidebar/header/footer chrome.
  const observeImages = () => {
    document.querySelectorAll('img').forEach(img => {
      if (observedImages.has(img)) return;
      if (!isQualifyingImage(img)) return;
      if (img.closest(NON_CONTENT_SELECTOR)) return;

      observedImages.add(img);
      imageObserver.observe(img);
    });
  };

  // Observe text nodes -- flat and redundant on purpose (see
  // SCORING_SELECTORS above): every matching element is scored on its own,
  // same granularity/sensitivity as before. Only the alert/border target is
  // deduplicated, in scoreTextElement/scoreImageElement above. 25 chars (not
  // 10) as the minimum -- short fragments are usually labels/badges/nav
  // items ("Related Posts", "12 Comments"), not real content, and are also
  // out-of-distribution for a sentence-level classifier, making their scores
  // less reliable on top of being pointless to check.
  const observeTextNodes = () => {
    document.querySelectorAll(SCORING_SELECTORS).forEach(elem => {
      if (observedElements.has(elem)) return;
      if (elem.textContent.length <= 25) return;
      if (elem.closest(NON_CONTENT_SELECTOR)) return;
      // Mostly links (nav menus, "Related posts" lists) -- chrome the
      // landmark-based exclusion above didn't catch by name.
      if (linkDensity(elem) >= 0.5) return;

      observedElements.add(elem);
      observer.observe(elem);
    });
  };

  // Virtualized feeds (windowed lists, Reddit's shreddit list, etc.) unmount
  // off-screen posts/comments entirely and mount a BRAND NEW element for the
  // same logical content when scrolled back into view -- checked before
  // anything else touches a freshly-added node so an already-flagged post's
  // border reapplies immediately instead of the border just staying gone,
  // and so it isn't treated as fresh content and re-scored/re-flagged a
  // second time. Only checked at aggregation-target granularity (the same
  // level highlightElement actually borders), not every inner paragraph.
  function checkForRemount(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (!window.mascot.reapplyHighlightIfKnown) return;
    // Resolve every raw match up to its canonical findContentAncestor()
    // boundary -- same as the initial-flagging path -- instead of treating
    // each raw AGGREGATION_SELECTORS hit as its own candidate. Without this,
    // a comment's own internal sub-elements (e.g. Reddit's "comment-body-hl"/
    // "comment-action-row-hl" wrapper divs, which match purely because
    // "comment" is in their CSS-module class name, not because they're a
    // separate item) get independently fingerprint-checked and can pick up
    // the border themselves -- spreading it onto content that was never
    // actually scored. The Set naturally collapses every raw match within
    // the same item down to one shared candidate.
    const candidates = new Set();
    const consider = (el) => candidates.add(findContentAncestor(el) || el);
    if (isDistinctItemTag(node) || node.matches(AGGREGATION_SELECTORS)) consider(node);
    node.querySelectorAll('*').forEach(el => {
      if (isDistinctItemTag(el) || el.matches(AGGREGATION_SELECTORS)) consider(el);
    });
    candidates.forEach(el => {
      if (window.mascot.reapplyHighlightIfKnown(el)) alertedOrPendingTargets.add(el);
    });
  }

  const mutationObserver = new MutationObserver((mutations) => {
    mutations.forEach(m => m.addedNodes.forEach(checkForRemount));
    observeTextNodes();
    observeImages();
  });

  // Two popup toggles gate this, combined: "Extension Active" is the master
  // switch (also gates the mascot and selection-analysis features below),
  // "Auto Detect" is specifically the passive scroll-based scanner -- lets
  // someone keep Peekat available for manual selection analysis (right-click
  // / auto-analyze-on-highlight) without it constantly scanning everything
  // as they scroll. Both kept live via chrome.storage.onChanged so toggling
  // in the popup takes effect immediately, no page reload needed.
  let extensionEnabled = true;
  let autoDetectEnabled = true;
  let scanningActive = false;

  function startScanning() {
    if (scanningActive) return;
    scanningActive = true;
    observeTextNodes();
    observeImages();
    mutationObserver.observe(document.body, { childList: true, subtree: true });
  }

  function stopScanning() {
    if (!scanningActive) return;
    scanningActive = false;
    observer.disconnect();
    imageObserver.disconnect();
    mutationObserver.disconnect();
    // Clear "already registered for observation" bookkeeping (not
    // processedElements, which means "already scored/decided" and should
    // stay permanent) so a later restart re-discovers anything not yet
    // judged instead of silently skipping it forever.
    observedElements.clear();
    observedImages.clear();
  }

  function syncScanningState() {
    if (extensionEnabled && autoDetectEnabled) startScanning();
    else stopScanning();
  }

  chrome.storage.sync.get({ enabled: true, autoDetectEnabled: true }, (s) => {
    extensionEnabled = s.enabled;
    autoDetectEnabled = s.autoDetectEnabled;
    syncScanningState();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    if (!('enabled' in changes) && !('autoDetectEnabled' in changes)) return;
    if ('enabled' in changes) extensionEnabled = changes.enabled.newValue;
    if ('autoDetectEnabled' in changes) autoDetectEnabled = changes.autoDetectEnabled.newValue;
    syncScanningState();
  });

  // Manual text-selection analysis -- deliberately NOT using contentText()'s
  // element-walking/chrome-exclusion logic here: that exists to guess post/
  // comment boundaries and exclude furniture the user never asked for, but
  // a manual selection needs none of that -- the user already delimited
  // exactly what to include by dragging it. The plain flattened selection
  // string is exactly right.
  function getSelectionText() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return '';
    return sel.toString().trim();
  }

  const MIN_SELECTION_LENGTH = 25; // same floor as SCORING_SELECTORS' own gate

  // Right-click "Analyze with Peekat" -- always available, relayed here by
  // background.js's context menu handler.
  chrome.runtime.onMessage.addListener((request) => {
    if (request.action !== 'analyzeSelection') return;
    if (!window.mascot.enabled) return;
    const text = getSelectionText();
    if (text.length < MIN_SELECTION_LENGTH) return;
    window.mascot.analyzeNow(text.substring(0, 500));
  });

  // Popup's "Auto-Analyze Selection" toggle -- off by default (right-click
  // is the primary, deliberate flow); when on, debounces selectionchange
  // the same "wait for it to settle" idea as the dwell timer above, just
  // tuned shorter since this is an active user gesture, not passive
  // scrolling -- fires only once the selection has been stable for a beat,
  // never mid-drag. lastAutoAnalyzedText guards against re-firing on a
  // selection that hasn't actually changed.
  let autoAnalyzeSelection = false;
  let lastAutoAnalyzedText = '';
  let selectionDebounceTimer = null;
  const SELECTION_DEBOUNCE_MS = 700;

  document.addEventListener('selectionchange', () => {
    if (!autoAnalyzeSelection || !window.mascot.enabled) return;
    clearTimeout(selectionDebounceTimer);
    selectionDebounceTimer = setTimeout(() => {
      const text = getSelectionText();
      if (text.length < MIN_SELECTION_LENGTH) return;
      if (text === lastAutoAnalyzedText) return;
      lastAutoAnalyzedText = text;
      window.mascot.analyzeNow(text.substring(0, 500));
    }, SELECTION_DEBOUNCE_MS);
  });

  chrome.storage.sync.get({ autoAnalyzeSelection: false }, (s) => {
    autoAnalyzeSelection = s.autoAnalyzeSelection;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !('autoAnalyzeSelection' in changes)) return;
    autoAnalyzeSelection = changes.autoAnalyzeSelection.newValue;
  });
}, 500);
