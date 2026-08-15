// Maps the /verdict endpoint's `is_good_news` + `verdict` fields to a mascot
// emotion. The claim's *truth* flips the polarity of its *goodness*: a false
// "good news" claim is a letdown (sad), a false "bad news" claim is a relief
// (happy). `unverifiable` can't be scored either way, so it stays neutral.
//
// | is_good_news | verdict       | emotion |
// |--------------|---------------|---------|
// | true         | true          | happy   |
// | true         | false         | sad     |
// | false        | true          | sad     |
// | false        | false         | happy   |
// | any          | unverifiable  | neutral |

const VERDICT_EMOTION_MAP = {
  true: { true: 'happy', false: 'sad' },
  false: { true: 'sad', false: 'happy' },
};

// verdict: 'true' | 'false' | 'unverifiable' (raw string from the /verdict response)
// isGoodNews: boolean | null/undefined
// returns: 'happy' | 'sad' | 'neutral'
function getVerdictEmotion(isGoodNews, verdict) {
  const normalizedVerdict = String(verdict).trim().toLowerCase();
  if (normalizedVerdict !== 'true' && normalizedVerdict !== 'false') return 'neutral';
  if (typeof isGoodNews !== 'boolean') return 'neutral';

  return VERDICT_EMOTION_MAP[isGoodNews][normalizedVerdict];
}

window.VerdictEmotionMap = { getVerdictEmotion };
