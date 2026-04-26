# Phased Tailoring API Design

**Date:** 2026-04-26  
**Status:** Design (Ready for Review)  
**Goal:** Improve resume tailoring quality by exposing SKILL.md workflow as three reusable, phased API endpoints

---

## Problem Statement

Current resume tailoring (`generateTailoring()`) makes a single API call with a prompt template, delivering mediocre results because it skips critical phases from SKILL.md:

- **Phase 0 (Library):** Only works with one profile at a time; can't leverage resume library
- **Phase 2 (Template):** No structure optimization for the specific role
- **Phase 2.5 (Discovery):** No Q&A to surface undocumented experiences
- **Phase 3 (Assembly):** No transparent matching/scoring; just raw prompt output
- **Reusability:** JD analysis is bundled with tailoring; can't reuse across multiple resumes

**Result:** Tailored resumes lack depth, personalization, completeness, and consistency.

---

## Solution Overview

Split resume tailoring into **three independently callable endpoints** that correspond to SKILL.md phases:

1. **Analyze Job** — Phase 1: Research + gap analysis (reusable)
2. **Discover Experiences** — Phase 2.5: Surface hidden experiences (optional)
3. **Tailor Resume** — Phase 3-4: Assembly + generation with transparent matching

This allows:
- ✅ Reusing JD analysis across multiple resume profiles
- ✅ Optional experience discovery (skip if gaps are too large)
- ✅ Transparent matching scores and gap identification
- ✅ Better quality through modular, phased approach
- ✅ Fail-fast when domain fit is poor

---

## API Contract

### Endpoint 1: Analyze Job Description

Analyzes a job description and returns a success profile with core requirements classified against the candidate profile.

**Request:**
```json
POST /api/tailoring/analyze-job
{
  "jobDescription": "string (full JD text)"
}
```

**Response (Success):**
```json
{
  "success": true,
  "data": {
    "successProfile": {
      "coreRequirements": [
        {
          "requirement": "3+ years QA/test automation experience",
          "match": "direct|transferable|adjacent|hard_gap",
          "evidence": "Brief explanation why classified this way"
        }
        // ... more requirements
      ],
      "culturalFitSignals": ["string array of cultural fit themes"],
      "keyTerminology": ["RESTful APIs", "IoT protocols", "..."],
      "roleArchetype": "QA Specialist, Infrastructure Engineer, etc",
      "overallFitVerdict": "strong_fit|reasonable_fit|weak_fit|not_viable"
    },
    "gaps": [
      {
        "gap": "Embedded systems testing experience",
        "severity": "critical|important|nice_to_have"
      }
      // ... more gaps
    ]
  }
}
```

**Response (Not Viable):**
```json
{
  "success": true,
  "data": {
    "successProfile": { ... },
    "viability": "not_viable",
    "reason": "Too many hard gaps on mandatory requirements",
    "hardGaps": ["Embedded firmware knowledge", "IoT architecture", "..."]
  }
}
```

**Response (Error):**
```json
{
  "success": false,
  "error": "LLM API key not set or API call failed"
}
```

**Reusability:** Cache and reuse `successProfile` across multiple tailoring calls against the same job.

---

### Endpoint 2: Discover Experiences (Optional)

Surfaces undocumented or underrepresented experiences that address identified gaps. Implements Phase 2.5 of SKILL.md.

**Request:**
```json
POST /api/tailoring/discover-experiences
{
  "profile": { ResumeProfile object },
  "successProfile": { from Endpoint 1 response },
  "gaps": [ { gap: string, severity: string }, ... ]
}
```

**Response (With Discoveries):**
```json
{
  "success": true,
  "data": {
    "newExperiences": [
      {
        "description": "Automated test scripts using Python for embedded device validation",
        "bullet": "- Developed Python automation framework for embedded firmware testing, reducing QA cycle time by 40%",
        "addressesGaps": ["Embedded systems testing experience", "Python scripting for automation"]
      }
      // ... more discoveries
    ],
    "enrichedProfile": {
      // Original profile with new experiences integrated
      "sections": {
        "experience": {
          "items": [
            // ... original roles + newly discovered experiences
          ]
        }
      }
    }
  }
}
```

**Response (No Gaps Covered):**
```json
{
  "success": true,
  "data": {
    "newExperiences": [],
    "enrichedProfile": { /* same as input profile */ }
  }
}
```

**Two Implementation Approaches:**

- **Automated:** Claude generates discovery prompts, synthesizes answers, returns enriched profile (fast, less contextual)
- **Interactive:** Return gaps to client; client conducts Q&A; client sends answers back for enrichment (slower, more accurate)

**For MVP:** Automated approach (simpler integration).

---

### Endpoint 3: Tailor Resume

Generates tailored headline, summary, skills, and experience bullets optimized for a specific job. Implements Phase 3-4 with transparent matching.

**Request:**
```json
POST /api/tailoring/tailor-resume
{
  "profile": { ResumeProfile object (original or enriched from Endpoint 2) },
  "jobDescription": "string (full JD text)",
  "successProfile": { from Endpoint 1 response }
}
```

**Response (Success):**
```json
{
  "success": true,
  "data": {
    "headline": "Job Title from JD",
    "summary": "Tailored 3-5 sentence summary emphasizing JD fit",
    "skills": [
      {
        "name": "Backend Engineering",
        "keywords": ["Python", "REST APIs", "IoT protocols", "..."]
      }
      // ... more categories
    ],
    "experience": [
      {
        "company": "Company Name",
        "position": "Job Title",
        "summary": "- Reframed bullet 1\n- Reframed bullet 2\n- ..."
      }
      // ... all roles
    ],
    "matchingAnalysis": {
      "overallCoverage": 82,
      "matchBreakdown": {
        "direct": 45,
        "transferable": 25,
        "adjacent": 12
      },
      "unaddressedGaps": ["Oscilloscope experience", "C language familiarity"],
      "recommendation": "Strong fit on core requirements. Unaddressed gaps are preferred, not mandatory."
    }
  }
}
```

**Response (Error):**
```json
{
  "success": false,
  "error": "LLM API key not set or API call failed"
}
```

---

## Typical Application Flow

```
User provides Job Description
    ↓
[Call Endpoint 1: Analyze Job]
    ├─ Check overallFitVerdict
    ├─ If "not_viable": Show gap analysis, stop
    └─ If "reasonable_fit" or better: Continue
    ↓
Decision: Run experience discovery?
    ├─ If gaps are large, run Endpoint 2: Discover Experiences
    │   └─ Get enriched profile
    └─ Otherwise use original profile
    ↓
[Call Endpoint 3: Tailor Resume]
    ├─ Input: profile, JD, successProfile
    └─ Returns: tailored content + matchingAnalysis
    ↓
Display to user:
    ├─ Tailored headline, summary, skills, experience
    ├─ Coverage % (matchingAnalysis.overallCoverage)
    ├─ Unaddressed gaps (matchingAnalysis.unaddressedGaps)
    └─ Recommendation
```

---

## Reusability Example

**Scenario:** User has 3 similar job applications

```
Step 1: Call Endpoint 1 once
  input: JD for Role A
  output: successProfile_A (cached)

Step 2: Tailor multiple resumes against Role A
  Call Endpoint 3 with Resume 1 + successProfile_A
  Call Endpoint 3 with Resume 2 + successProfile_A  ← Reused!
  Call Endpoint 3 with Resume 3 + successProfile_A  ← Reused!

Cost savings: 1 expensive Endpoint 1 call + 3 cheap Endpoint 3 calls
vs. Current: 4 expensive bundled calls (everything repeated)
```

---

## Data Models

**ResumeProfile** (already exists; used by Endpoints 2 & 3)
- `basics`: { name, label, summary }
- `sections`:
  - `skills`: { category, keywords[] }
  - `experience`: { items: [{ company, position, summary }] }
  - `projects`: { items: [{ name, description, keywords }] }
  - `education`: { items: [...] }

**SuccessProfile** (returned by Endpoint 1; consumed by Endpoints 2 & 3)
- `coreRequirements[]`: { requirement, match, evidence }
- `culturalFitSignals[]`: string
- `keyTerminology[]`: string
- `roleArchetype`: string
- `overallFitVerdict`: enum

**Gap** (internal; used across endpoints)
- `gap`: string
- `severity`: "critical" | "important" | "nice_to_have"

**TailoredData** (returned by Endpoint 3)
- `headline`: string
- `summary`: string
- `skills[]`: { name, keywords[] }
- `experience[]`: { company, position, summary }

**MatchingAnalysis** (returned by Endpoint 3; new transparency)
- `overallCoverage`: number (0-100%)
- `matchBreakdown`: { direct, transferable, adjacent }
- `unaddressedGaps`: string[]
- `recommendation`: string

---

## Integration with Existing Code

**Files to refactor:**
1. `orchestrator/src/server/services/summary.ts`
   - Extract current `generateTailoring()` logic into 3 functions
   - `analyzeJobDescription(jd)` → Endpoint 1
   - `discoverExperiences(profile, successProfile, gaps)` → Endpoint 2
   - `tailorResume(profile, jd, successProfile)` → Endpoint 3

**New file:**
- `orchestrator/src/server/api/routes/tailoring.ts`
  - Three route handlers (POST endpoints)
  - Request validation
  - Error handling

**Reuse existing:**
- `LlmService` (already available)
- `SUCCESS_PROFILE_SCHEMA` (already defined)
- `TAILORING_SCHEMA` (already defined)
- Prompt template system (enhance with matching transparency)

**Breaking changes:** None. Existing `generateTailoring()` can remain for backwards compatibility (deprecated or refactored to call all 3 endpoints internally).

---

## Error Handling

**Endpoint 1 returns "not_viable":**
- Do not proceed to tailoring
- Show user the structured gap analysis
- Suggest alternatives (different role, different company)

**Endpoint 2 finds no new experiences:**
- Return empty `newExperiences[]`
- Return original profile unchanged
- Proceed to Endpoint 3 with original profile

**Endpoint 3 finds weak matches (<60% coverage):**
- Return `matchingAnalysis` with coverage % and gaps
- Let user decide: proceed anyway, run more discovery, or skip
- Never skip gaps silently; always report them

**API errors:**
- LLM API key missing → Return 401 with clear message
- LLM API call failed → Return 500 with error details + context
- Invalid schema response → Return 400 with validation error

---

## Success Criteria

**Endpoint 1 (Analyze Job) working when:**
- ✅ Returns valid successProfile with requirements classified
- ✅ Accurately identifies hard_gaps (domain expertise mismatches)
- ✅ overallFitVerdict correctly predicts viability
- ✅ Can be reused across multiple tailoring calls without re-calling

**Endpoint 2 (Discover Experiences) working when:**
- ✅ Identifies gaps from successProfile
- ✅ Returns new experiences that genuinely address gaps
- ✅ Enriched profile includes both original + new content
- ✅ Can be skipped without breaking Endpoint 3

**Endpoint 3 (Tailor Resume) working when:**
- ✅ Generates headline, summary, skills, experience
- ✅ Uses successProfile to guide reframing (Phase 3 matching)
- ✅ Returns matchingAnalysis with coverage % and unaddressed gaps
- ✅ Quality is noticeably better than single-call approach

**Overall quality improvement:**
- Coverage: Resumes match >75% of JD requirements (vs. ~60% current)
- Depth: Use both original + discovered experiences (vs. original only)
- Transparency: Users see gaps, not just polished output
- Reusability: JD analysis is independent, reusable commodity

---

## Testing Approach

**Unit tests (per endpoint):**
- Endpoint 1: Verify gap classification accuracy on various JD types
- Endpoint 2: Verify new experiences address identified gaps
- Endpoint 3: Verify headline/summary/skills match JD terminology

**Integration tests:**
- Full workflow: Analyze → Discover → Tailor
- Reusability: Analyze once, tailor multiple profiles
- Viability handling: Stop gracefully on "not_viable"

**Manual testing:**
- Happy path: Strong fit role
- Weak fit: Role with some gaps (exercise Endpoint 2)
- Poor fit: Role with hard_gaps (exercise "not_viable" handling)
- Real-world: Apply to actual job postings, review output quality

---

## Next Steps

1. ✅ Design approved (this document)
2. Create implementation plan (invoke writing-plans)
3. Implement Endpoint 1 (analyzeJobDescription)
4. Implement Endpoint 2 (discoverExperiences)
5. Implement Endpoint 3 (tailorResume) with matching transparency
6. Add route handlers (routes/tailoring.ts)
7. Test all three endpoints + integration
8. Update client components to use new phased API
9. Deprecate old single-call approach (or retire)
