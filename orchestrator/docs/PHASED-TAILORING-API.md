# Phased Tailoring API

## Overview

Three composable endpoints for high-quality, transparent resume tailoring:

1. **Analyze Job** — Parse JD, classify candidate fit
2. **Discover Experiences** — Surface undocumented skills
3. **Tailor Resume** — Reframe content with matching transparency

## Quick Start

### Endpoint 1: Analyze Job

```bash
curl -X POST http://localhost:3000/api/tailoring/analyze-job \
  -H "Content-Type: application/json" \
  -d '{"jobDescription": "Seeking Python engineer with REST API experience..."}'
```

**Response:**
```json
{
  "success": true,
  "data": {
    "successProfile": {
      "coreRequirements": [...],
      "keyTerminology": ["Python", "REST APIs"],
      "overallFitVerdict": "reasonable_fit"
    },
    "gaps": [
      {"gap": "Embedded systems", "severity": "critical"}
    ]
  }
}
```

### Endpoint 2: Discover Experiences

```bash
curl -X POST http://localhost:3000/api/tailoring/discover-experiences \
  -H "Content-Type: application/json" \
  -d '{
    "profile": { /* candidate profile */ },
    "successProfile": { /* from endpoint 1 */ },
    "gaps": [ /* from endpoint 1 */ ]
  }'
```

**Response:**
```json
{
  "success": true,
  "data": {
    "newExperiences": [
      {
        "description": "Python automation framework",
        "bullet": "- Developed Python automation...",
        "addressesGaps": ["Python scripting"]
      }
    ],
    "enrichedProfile": { /* original profile + discoveries */ }
  }
}
```

### Endpoint 3: Tailor Resume

```bash
curl -X POST http://localhost:3000/api/tailoring/tailor-resume \
  -H "Content-Type: application/json" \
  -d '{
    "profile": { /* original or enriched */ },
    "jobDescription": "...",
    "successProfile": { /* from endpoint 1 */ }
  }'
```

**Response:**
```json
{
  "success": true,
  "data": {
    "headline": "Python Software Engineer",
    "summary": "...",
    "skills": [...],
    "experience": [...],
    "matchingAnalysis": {
      "overallCoverage": 82,
      "matchBreakdown": {"direct": 45, "transferable": 25, "adjacent": 12},
      "unaddressedGaps": ["Embedded systems"],
      "recommendation": "Strong fit..."
    }
  }
}
```

## Usage Pattern

**Single Resume:**
```
analyze-job(jd)
  → discover-experiences(profile, successProfile, gaps)
  → tailor-resume(enrichedProfile, jd, successProfile)
```

**Multiple Resumes (Cost Optimization):**
```
analyze-job(jd) [once]
  ├→ tailor-resume(profile1, jd, successProfile)
  ├→ tailor-resume(profile2, jd, successProfile)
  └→ tailor-resume(profile3, jd, successProfile)
```

## Benefits

- **Modularity**: Each endpoint is independent, composable
- **Reusability**: Analyze JD once, reuse for multiple resumes
- **Transparency**: See matching scores, coverage %, gaps
- **Quality**: Modular design enables better optimization
- **Control**: Skip phases (e.g., discovery) as needed

## Error Handling

- Missing API key → `401 Unauthorized`
- Invalid input → `400 Bad Request`
- LLM failure → `500 Internal Error`

All errors include `error` field with details.
