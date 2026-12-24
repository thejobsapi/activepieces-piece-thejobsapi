# Changelog

## 0.1.0

First version.

- **Try with free sample jobs** reads a single US sample page without credentials.
- Type a city to see suggestions from the US sample or the selected country and region. You can also enter a city manually.
- Connection: API key, checked with a request that returns no job records.
- Action **Search Jobs**: `GET /v1/jobs` with filters, cursor pagination and bounds on jobs and requests.
- Action **Get Job**: `GET /v1/jobs/{id}`.
- Trigger **New Job**: polls on a chosen schedule, de-duplicates by job ID and caps the jobs per check.
