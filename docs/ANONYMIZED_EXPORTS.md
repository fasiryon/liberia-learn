# Anonymized Exports

## Export Types
- Governed platform exports:
  - `student_performance`
  - `class_summary`
  - `monthly_report`
  - `intervention_effectiveness`
  - `ai_usage`
- MOE exports:
  - national aggregate CSV
  - district aggregate CSV
  - school totals CSV
  - printable national summary

## Authorization
- Governed export job routes are platform-admin-only.
- Approval and download remain separated.
- Unapproved or incomplete governed exports cannot be downloaded.
- MOE exports require MOE official or platform admin access.

## Anonymization Strategy
- Direct PII is stripped with `stripPiiFromRecord()` and `anonymizeRows()`.
- Names are replaced with deterministic anonymized labels.
- Emails are anonymized.
- Phones are redacted.
- Dates may be generalized.
- The MOE school export has no row for a pupil: it is one line of totals. A result with fewer than five pupils behind it is hidden.

## Data Shape Guarantees
- National and district MOE exports contain school-level metrics only.
- The school export contains one line of totals for the school and nothing about a single pupil.
- Governed export downloads are audited and access logged.
