# The Jobs API piece for Activepieces

Use The [Jobs API](https://thejobsapi.com/) in [Activepieces](https://www.activepieces.com) to search active listings in the United States, Canada, the United Kingdom, Australia and Germany. Start a flow when a new job matches a saved search.

This piece is built and maintained by The Jobs API.

Choose **Try with free sample jobs** to test a flow without a connection. The daily US sample uses no account credits. Use the optional title and city filters, then pass `next_cursor` to another sample step with the same filters for the next page. Check `sample.size` for the size of the current pool. The sample rotates, so use the connected trigger for alerts.

## What is in it

| Kind       | Name                          | What it does                                                                                     |
| ---------- | ----------------------------- | ------------------------------------------------------------------------------------------------ |
| Action     | **Try with free sample jobs** | Read one US sample page without a key.                                                           |
| Connection | **API Key**                   | One field. Checked when you save it, with a request that returns no job records.                 |
| Action     | **Search Jobs**               | Finds jobs in one country with filters. Follows the cursor up to the number of jobs you ask for. |
| Action     | **Get Job**                   | Gets one job by its ID, with its full description.                                               |
| Trigger    | **New Job**                   | Runs when a job matching your search is first seen. Use it for job alerts.                       |

Other countries are not covered. A search reads one country at a time.

## Install

The package name is `@thejobsapi/piece-thejobsapi`. It needs Activepieces 0.82.0 or newer.

Build the archive locally with Node.js 22 and npm. No published npm release is needed.

```sh
npm ci --ignore-scripts
npm run check
npm pack ./dist
```

Ask a platform admin to upload the resulting archive under **Platform Admin → Catalogue → Pieces → Install Piece**. See [Managing pieces](https://www.activepieces.com/docs/admin-guide/guides/manage-pieces). I tested the packed bundle in isolation and ran the sample action in a local Activepieces 0.95.0 builder in development mode. Account searches and triggers used simulated responses.

## Connect your account

Search Jobs, Get Job and New Job use your account allowance. A 14-day free trial is available. Continued account access requires a [plan](https://thejobsapi.com/pricing).

1. [Start the free trial](https://thejobsapi.com/sign-up), or sign in if you have an account.
2. Create a key on the [API keys page](https://thejobsapi.com/dashboard/keys). The full key is shown once.
3. In Activepieces, add a **The Jobs API** connection and paste the key.

The key is sent only to `https://api.thejobsapi.com`, in the `Authorization` header. It is never written to step output or to error messages. More in the [authentication guide](https://thejobsapi.com/docs/authentication).

## Search Jobs

| Field                        | Notes                                                                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Country                      | United States, Canada, United Kingdom, Australia or Germany.                                                                                                      |
| Search                       | Words in the title, employer and description. `"an exact phrase"`, `OR`, `-exclude` and `prefix*` work. See the [search guide](https://thejobsapi.com/docs/jobs). |
| Job Title                    | Words in the title only, same syntax. `nurse -senior`.                                                                                                            |
| City                         | Ideally with its region: `Houston, TX`, `Toronto, ON`, `Glasgow, Scotland`.                                                                                       |
| States, Provinces or Regions | Codes or names separated by commas: `NY,TX`, `ON,BC`, `SCT`, `NSW`, `BY`.                                                                                         |
| Remote                       | Any, remote jobs only, or exclude remote jobs.                                                                                                                    |
| Salary                       | Any, only jobs with a stated salary, or only jobs without one.                                                                                                    |
| Employment Types             | Full time, part time, contractor, temporary, intern, volunteer, per diem.                                                                                         |
| Sources                      | Hiring systems separated by commas, for example `workday,greenhouse`.                                                                                             |
| Job Description              | Left out by default. Plain text, HTML or both.                                                                                                                    |
| Include Employer Profile     | Adds a short employer profile to each job.                                                                                                                        |
| First Seen Within            | Last hour, 24 hours, 7 days, 30 days or 6 months.                                                                                                                 |
| Max Results                  | 1 to 1,000. Default 25.                                                                                                                                           |
| Cursor                       | The `next_cursor` of an earlier run, to continue where it stopped.                                                                                                |

The step returns:

```json
{
  "jobs": [
    {
      "id": 1000001,
      "title": "Warehouse Supervisor",
      "organization": "Example Logistics Co.",
      "url": "https://careers.example.com/jobs/1000001",
      "locations": [
        {
          "label": "Columbus, OH",
          "city": "Columbus",
          "state": "OH",
          "country": "US"
        }
      ],
      "remote": false,
      "employment_types": ["FULL_TIME"],
      "salary": {
        "min": 28,
        "max": 32,
        "currency": "USD",
        "period": "HOUR",
        "source": "employer"
      }
    }
  ],
  "count": 1,
  "next_cursor": null,
  "requests_made": 1,
  "skipped_records": 0,
  "usage": {
    "plan": "trial",
    "period_end": "2027-01-06T00:00:00.000Z",
    "jobs_remaining": 9999,
    "requests_remaining": 9999
  }
}
```

The employer in this example is invented. Jobs are passed on exactly as the API sends them; the full list of fields is in the [API documentation](https://thejobsapi.com/docs/jobs).

Things to know:

- **Salary is the employer's stated figure, or `null`.** It is never estimated. `period` is `HOUR`, `DAY`, `WEEK`, `MONTH` or `YEAR` and `currency` is the employer's currency, so do not treat a figure as an annual US dollar amount without checking both.
- **A run makes at most 10 requests.** The API can return a short or empty page while more results remain, so the step keeps following the cursor until it has the jobs you asked for, the results end, or it has made 10 requests. If it stops early, `next_cursor` is set: pass it to the Cursor field of another Search Jobs step to continue.
- `usage` shows what is left of your plan after the run, so a flow can stop itself when little remains.

## Get Job

Give it a **Job ID** (the `id` of a job from Search Jobs or from the trigger). It returns the full job, including `description_text` and `description_html`, even when the job has expired. It counts as one request and one job.

## New Job trigger

Choose a search (the same filters as Search Jobs), how often to check, and the most new jobs to send per check. Each new job starts the flow once.

- **Only new jobs.** Turning the trigger on asks the API nothing. Jobs first seen before that moment are never sent.
- **No repeats.** The trigger remembers the IDs of the last 2,000 jobs it sent and never sends one twice.
- **Bounded use.** A check is normally one request, never more than three, and asks only for as many jobs as it may send.

What the trigger can use in a 31-day month:

| Check For New Jobs   | Checks | Jobs at most, with 10 per check |
| -------------------- | -----: | ------------------------------: |
| Every 15 minutes     |  2,976 |                          29,760 |
| Every 30 minutes     |  1,488 |                          14,880 |
| Every hour (default) |    744 |                           7,440 |
| Every 6 hours        |    124 |                           1,240 |
| Once a day           |     31 |                             310 |

Check your [current plan limits](https://thejobsapi.com/pricing) before enabling frequent checks.

When more jobs arrive between two checks than **Max New Jobs Per Check**, the newest are sent first and older ones can be skipped. Raise the number or check more often for a busy search.

**Test trigger** in the builder shows up to five of the newest matching jobs (one request).

## Errors

Every error from the API is turned into a sentence that says what to do. The key is never part of it.

| Status          | Meaning                                                | What the piece does                                                     |
| --------------- | ------------------------------------------------------ | ----------------------------------------------------------------------- |
| 400             | A search value was not accepted                        | Fails with the API's own explanation                                    |
| 401             | The key is missing, wrong or revoked                   | Fails; points to the [keys page](https://thejobsapi.com/dashboard/keys) |
| 402             | The trial ended and no plan is active                  | Fails; points to [plans](https://thejobsapi.com/pricing)                |
| 403             | The country is not in your plan                        | Fails with the API's explanation                                        |
| 404             | No job has that ID                                     | Fails and names the ID                                                  |
| 429, rate limit | Too many requests in a minute                          | Waits for `Retry-After` (up to 30 seconds), tries twice more            |
| 429, allowance  | The plan's jobs or requests for the period are used up | Fails at once; it does not retry                                        |
| 502, 503, 504   | The API is temporarily unavailable                     | Tries twice more, then fails                                            |
| No answer       | Timeout after 30 seconds, or a failed connection       | Tries twice more, then fails                                            |

The trigger retries once instead of twice and waits at most 10 seconds, because the next check comes anyway. More in [Errors, limits and usage](https://thejobsapi.com/docs/errors).

## Limits of this version

- Search and single-job lookup only. The feed endpoints, the company directory and the newer search filters (skills, department, career level) are not included.
- The trigger relies on the API returning the newest jobs first, as its documentation states.
- "Once a day" checks shortly after midnight UTC.
- Texts are in English only.

## Development

```bash
npm ci --ignore-scripts
```

```bash
npm run check
```

`npm run check` runs the typecheck, ESLint, Prettier, the tests, the build and a check that the built bundle loads on its own.

- **The tests need no API key and no network.** Most replace the HTTP layer. One file uses the real HTTP client against a server on `127.0.0.1` that imitates the API. Employers in the test data are invented.
- **The build** (`npm run build`) writes `dist/`: one self-contained `dist/src/index.js` and a `package.json` with no dependencies, the same layout Activepieces gives its own pieces ([Bundling Pieces](https://www.activepieces.com/docs/build-pieces/misc/bundling-pieces)). `npm pack ./dist` makes the archive that Activepieces can install.
- The piece is written against `@activepieces/pieces-framework` 0.32.0. Requests use the built-in Node.js fetch client with redirects disabled.

## City suggestions

Type a city, then select a match or use your own text. The free action suggests cities from the current US sample. Connected searches and alerts use the selected country and any region codes you entered. Suggestions never send the typed text or an API key. They use no job credits.

City suggestions for connected searches are adapted from [GeoNames](https://www.geonames.org/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Place names and region codes are normalized and deduplicated. Bundled dependency licenses are included in `THIRD-PARTY-NOTICES.txt`.

## License

[MIT](LICENSE) © The [Jobs API](https://thejobsapi.com/)
