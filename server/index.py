from flask import Flask, request, jsonify
import detoxify.detoxify as _detoxify_internal
from detoxify import Detoxify
from transformers import pipeline
from PIL import Image
from io import BytesIO
import json
import os
from dotenv import load_dotenv

load_dotenv()

# Newer transformers versions no longer support detoxify's old trick of
# building the model from a bare config (pretrained_model_name_or_path=None)
# and loading weights from a local state_dict on top - it now tries to
# resolve "None" as a repo id on the Hub and fails. Point it at the real
# base-model id instead; the provided state_dict still overrides the
# downloaded weights, so the actual detoxify checkpoint is what gets used.
def _get_model_and_tokenizer(model_type, model_name, tokenizer_name, num_classes, state_dict, huggingface_config_path=None):
    import transformers as _transformers
    model_class = getattr(_transformers, model_name)
    model = model_class.from_pretrained(
        huggingface_config_path or model_type,
        num_labels=num_classes,
        state_dict=state_dict,
        local_files_only=huggingface_config_path is not None,
    )
    tokenizer = getattr(_transformers, tokenizer_name).from_pretrained(
        huggingface_config_path or model_type,
        local_files_only=huggingface_config_path is not None,
    )
    return model, tokenizer

_detoxify_internal.get_model_and_tokenizer = _get_model_and_tokenizer

app = Flask(__name__)

# Load models on startup
print("[Social Guard Server] Loading Detoxify model...")
detoxify = Detoxify('multilingual', device='cpu')

print("[Social Guard Server] Loading fake-news-bert model...")
fake_news_classifier = pipeline(
    "text-classification",
    model="dhruvpal/fake-news-bert",
    device=-1  # CPU (use 0 for GPU if available)
)

print("[Social Guard Server] Loading sdxl-detector model...")
image_classifier = pipeline(
    "image-classification",
    model="Organika/sdxl-detector",
    device=-1  # CPU (use 0 for GPU if available)
)

print("[Social Guard Server] Loading Tagalog profanity model...")
tagalog_profanity_classifier = pipeline(
    "text-classification",
    model="mginoben/roberta-tagalog-profanity-classifier",
    device=-1  # CPU (use 0 for GPU if available)
)

# CORS
@app.after_request
def add_cors_headers(response):
    response.headers['Access-Control-Allow-Origin'] = '*'
    response.headers['Access-Control-Allow-Headers'] = 'Content-Type'
    return response

@app.route('/test', methods=['POST', 'OPTIONS'])
def test():
    if request.method == 'OPTIONS':
        return '', 204

    data = request.get_json()
    message = data.get('message', '')

    if not message:
        return jsonify({'error': 'No message provided'})

    message = message[:500]

    try:
        detox_result = detoxify.predict(message)

        toxicity_score = float(detox_result.get('toxicity', 0))

        # Only run fake-news-bert on longer messages (misinformation needs context)
        word_count = len(message.split())
        if word_count > 10:
            fake_news_result = fake_news_classifier(message)[0]
            misinformation_prob = float(fake_news_result['score']) if fake_news_result['label'] == 'LABEL_1' else 1 - float(fake_news_result['score'])
        else:
            misinformation_prob = 0

        return jsonify({
            'message': message,
            'toxicity': round(toxicity_score, 3),
            'misinformation': round(misinformation_prob, 3),
            'toxicity_threshold': 0.6,
            'misinformation_threshold': 0.5,
            'flagged_toxicity': bool(toxicity_score > 0.6),
            'flagged_misinformation': bool(misinformation_prob > 0.5)
        })

    except Exception as e:
        print(f"[Error] /test failed: {e}")
        return jsonify({'error': str(e)})

@app.route('/score', methods=['POST', 'OPTIONS'])
def score():
    if request.method == 'OPTIONS':
        return '', 204

    data = request.get_json()
    text = data.get('text', '')

    if not text:
        return jsonify({'detectionType': None, 'message': 'No text provided'})

    # Limit text length for performance
    text = text[:500]

    # Run both models in parallel
    try:
        # Detoxify scores
        detox_result = detoxify.predict(text)
        toxicity_score = float(detox_result.get('toxicity', 0))

        # Detoxify's multilingual model doesn't cover Tagalog -- run a
        # dedicated Tagalog profanity classifier too and OR the two signals
        # together (same "OR, not average" pattern used for multi-image
        # AI-detection aggregation client-side): either model firing means
        # the text is toxic, so the combined score is whichever is higher.
        tagalog_result = tagalog_profanity_classifier(text)[0]
        tagalog_abusive_prob = float(tagalog_result['score']) if tagalog_result['label'] == 'Abusive' else 1 - float(tagalog_result['score'])
        toxicity_score = max(toxicity_score, tagalog_abusive_prob)

        # Only run fake-news-bert on longer text
        word_count = len(text.split())
        if word_count > 10:
            fake_news_result = fake_news_classifier(text)[0]
            misinformation_prob = float(fake_news_result['score']) if fake_news_result['label'] == 'LABEL_1' else 1 - float(fake_news_result['score'])
        else:
            misinformation_prob = 0

        # Thresholds
        toxicity_detected = toxicity_score > 0.6
        misinformation_detected = misinformation_prob > 0.5

        if toxicity_detected and misinformation_detected:
            detection_type = 'both'
            message = f"High toxicity ({toxicity_score:.0%}) + Misinformation risk ({misinformation_prob:.0%})"
        elif toxicity_detected:
            detection_type = 'toxicity'
            message = f"Toxicity detected ({toxicity_score:.0%})"
        elif misinformation_detected:
            detection_type = 'misinformation'
            message = f"Potential misinformation ({misinformation_prob:.0%})"
        else:
            detection_type = None
            message = ''

        return jsonify({
            'detectionType': detection_type,
            'message': message,
            'toxicity': toxicity_score,
            'misinformation': misinformation_prob
        })

    except Exception as e:
        print(f"[Error] /score failed: {e}")
        return jsonify({'detectionType': None, 'message': f'Error: {str(e)}'})

@app.route('/score-image', methods=['POST', 'OPTIONS'])
def score_image():
    if request.method == 'OPTIONS':
        return '', 204

    data = request.get_json()
    image_url = data.get('imageUrl', '')

    if not image_url:
        return jsonify({'error': 'No imageUrl provided'})

    try:
        import requests

        resp = requests.get(image_url, timeout=8, headers={'User-Agent': 'Mozilla/5.0'})
        resp.raise_for_status()

        img = Image.open(BytesIO(resp.content)).convert('RGB')
        results = image_classifier(img)

        artificial_result = next((r for r in results if r['label'] == 'artificial'), None)
        ai_probability = float(artificial_result['score']) if artificial_result else 0.0

        return jsonify({
            'isAiGenerated': bool(ai_probability > 0.7),
            'confidence': round(ai_probability, 3)
        })

    except Exception as e:
        print(f"[Error] /score-image failed: {e}")
        return jsonify({'error': str(e)})

def _ollama_web_search(query, headers):
    # Ollama Cloud's own web search endpoint -- same API key as the chat
    # call above, no separate service/key needed. Degrades to "no sources"
    # rather than failing the whole /verdict request: a search hiccup
    # shouldn't take down fact-checking, it should just fall back to the
    # unverifiable path below.
    import requests
    try:
        resp = requests.post(
            'https://ollama.com/api/web_search',
            json={'query': query, 'max_results': 5},
            headers=headers,
            timeout=10
        )
        if resp.status_code != 200:
            return []
        return resp.json().get('results', [])
    except Exception as e:
        print(f"[Warning] web_search failed: {e}")
        return []


@app.route('/search', methods=['POST', 'OPTIONS'])
def search():
    # "Web Search" -- a classic, un-reasoned search: reuses the same
    # _ollama_web_search helper /verdict grounds its references with, just
    # returned as-is with no LLM reasoning pass on top. Deliberately a
    # separate, simpler endpoint from /verdict rather than a mode flag on it
    # -- callers that just want a list of results to browse shouldn't pay
    # for (or wait on) a chat completion they don't need.
    if request.method == 'OPTIONS':
        return '', 204

    data = request.get_json()
    query = data.get('query', '')

    if not query:
        return jsonify({'results': []})

    ollama_key = os.getenv('OLLAMA_API_KEY', '')
    headers = {'Content-Type': 'application/json'}
    if ollama_key:
        headers['Authorization'] = f'Bearer {ollama_key}'

    results = _ollama_web_search(query[:200], headers)
    return jsonify({
        'results': [
            {'title': r.get('title', ''), 'url': r.get('url', ''), 'content': (r.get('content') or '')[:300]}
            for r in results
        ]
    })


@app.route('/verdict', methods=['POST', 'OPTIONS'])
def verdict():
    if request.method == 'OPTIONS':
        return '', 204

    data = request.get_json()
    text = data.get('text', '')

    if not text:
        return jsonify({'error': 'No text provided'})

    try:
        import requests

        ollama_url = os.getenv('OLLAMA_CLOUD_URL', 'https://ollama.com/api/chat')
        ollama_key = os.getenv('OLLAMA_API_KEY', '')

        headers = {'Content-Type': 'application/json'}
        if ollama_key:
            headers['Authorization'] = f'Bearer {ollama_key}'

        # Ground the finding in real, retrieved sources instead of letting the
        # model just assert something from memory -- an LLM asked to "cite a
        # source" without anything to cite from will happily invent a
        # plausible-looking but fake one. Searching first and constraining the
        # model to reference only urls that were actually found (verified
        # server-side below, not just trusted from the prompt) is what
        # actually prevents that. A finding can legitimately be backed by more
        # than one source, so this is a list, not a single pick.
        search_results = _ollama_web_search(text[:200], headers)

        if search_results:
            sources_block = "\n".join(
                f"[{i + 1}] {r.get('title', '')} - {r.get('url', '')}\n{(r.get('content') or '')[:300]}"
                for i, r in enumerate(search_results)
            )
            sources_instruction = f"""

Sources found:
{sources_block}

Base your finding on these sources. Set "references" to an array of the exact urls above that support your finding (can be more than one, or just one) -- an empty array if none of them are actually relevant to this claim."""
        else:
            sources_instruction = "\n\nNo sources were found for this claim. Set verdict to \"unverifiable\" and references to an empty array unless the claim is trivially self-evident."

        # JSON-mode: the model returns structured fields directly, so the frontend
        # no longer has to regex-parse a 3-sentence paragraph. verdict/is_good_news
        # aren't consumed by the UI yet (verdict is intentionally never shown -- the
        # user decides for themselves) but are kept in the response shape for later use.
        prompt = f"""Analyze this social media text. Respond with a single JSON object only, no other text:
1. Claim: What does the text claim?
2. Finding: What did you find about this claim?
3. Verdict: Is it true, false, or unverifiable?
4. Is it a good news?
5. References: an array of source urls that ground your finding, or an empty array.
{sources_instruction}

Text: "{text[:300]}"

Response: {{"claim": "...", "finding": "...", "verdict": "...", "is_good_news": true, "references": ["https://..."]}}"""

        response = requests.post(
            ollama_url,
            json={
                'model': 'gpt-oss:120b',
                'messages': [{'role': 'user', 'content': prompt}],
                'format': 'json',
                'stream': False
            },
            headers=headers,
            timeout=15
        )

        if response.status_code != 200:
            return jsonify({'error': f'Service error (HTTP {response.status_code})'})

        raw_content = response.json().get('message', {}).get('content', '')
        try:
            parsed = json.loads(raw_content)
        except (json.JSONDecodeError, TypeError):
            return jsonify({'error': 'Model returned invalid JSON'})

        # Don't just trust the model followed the "only cite real sources"
        # instruction -- verify every claimed reference url actually matches
        # one of the sources it was given, so a hallucinated url can't slip
        # through. Anything not found in search_results is silently dropped
        # rather than passed through.
        search_by_url = {r.get('url'): r for r in search_results if r.get('url')}
        raw_refs = parsed.get('references')
        if not isinstance(raw_refs, list):
            raw_refs = []
        references = [
            {'title': search_by_url[url].get('title', ''), 'url': url}
            for url in raw_refs
            if isinstance(url, str) and url in search_by_url
        ]

        return jsonify({
            'claim': parsed.get('claim', ''),
            'finding': parsed.get('finding', ''),
            'verdict': parsed.get('verdict', ''),
            'is_good_news': parsed.get('is_good_news'),
            'references': references
        })

    except Exception as e:
        print(f"[Error] /verdict failed: {e}")
        return jsonify({'error': str(e)})

if __name__ == '__main__':
    port = int(os.getenv('PORT', 3000))
    print(f"[Social Guard Server] Starting on http://localhost:{port}")
    # threaded=True lets /score, /score-image, and /verdict run concurrently instead
    # of queuing behind each other -- safe here because PyTorch's tensor ops release
    # the GIL during compute, so the model calls get genuine parallelism from threads.
    app.run(debug=False, host='localhost', port=port, threaded=True)
