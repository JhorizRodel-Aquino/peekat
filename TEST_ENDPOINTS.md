# Test Endpoints

## Layer 1: /test (Detoxify + fake-news-bert)

### Test toxicity:
```bash
curl -X POST http://localhost:3000/test -H "Content-Type: application/json" -d '{"message":"fuck you"}'
```

### Test misinformation:
```bash
curl -X POST http://localhost:3000/test -H "Content-Type: application/json" -d '{"message":"SHARE BEFORE DELETED doctors hate this"}'
```

### Test normal text:
```bash
curl -X POST http://localhost:3000/test -H "Content-Type: application/json" -d '{"message":"this is normal text"}'
```

## Layer 2: /verdict (Ollama reasoning)

### Test Duterte news:
```bash
curl -X POST http://localhost:3000/verdict -H "Content-Type: application/json" -d '{"text":"🚨 BREAKING NEWS!! 🚨 Former Philippine President Rodrigo Duterte remains in the custody of the International Criminal Court in connection with the case concerning alleged crimes against humanity. The ICC issued an arrest warrant for Duterte in March 2025, and he was surrendered to the Court on 12 March 2025. In March 2026, the ICC Appeals Chamber rejected an appeal challenging the decision concerning his detention. The ICC case is continuing through the Court'\''s judicial process."}'
```

### Test violence:
```bash
curl -X POST http://localhost:3000/verdict -H "Content-Type: application/json" -d '{"text":"kill all enemies now"}'
```
