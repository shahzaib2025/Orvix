# Agent Search Providers

The Orvix Agent uses its own ordered web-search fallback chain:

```text
TinyFish -> Exa -> Tavily -> Firecrawl -> Parallel -> DuckDuckGo
```

Serper is reserved for Fast and Live Voice. The Agent never calls Serper.

## Configure keys

Add any of these to the project `.env` file for development, or the Orvix user-data `.env` file for a packaged build:

```dotenv
TINYFISH_API_KEY=
EXA_API_KEY=
TAVILY_API_KEY=
FIRECRAWL_API_KEY=
PARALLEL_API_KEY=
```

The chain skips providers with no key. Provider keys are read by the Electron main process and are never sent to the model or included in search results.

## Fallback behavior

The Agent moves to the next provider when a provider:

- is not configured
- times out or has a network error
- returns HTTP 401, 402, 403, 429, or a server error
- returns no results
- returns only results that fail the existing search-quality filter

HTTP 429 uses the provider's `Retry-After` value when available. Invalid or exhausted credentials cool down for 10 minutes; server/network failures cool down for 30 seconds. After all providers fail, the Agent tries DuckDuckGo. If DuckDuckGo also fails, the tool reports `unavailable` and the Agent must not invent findings.

## Source reading

`web_search` returns search excerpts only. The Agent should use `fetch_webpage` for the actual source pages, or the in-app `browser` for interactive pages, and cite the URLs it actually read.

This routing applies to `web_search`. The separate Google Images tool (`find_images` with `provider: "google"`) still uses the Serper image endpoint; Wikimedia Commons remains the no-key image provider.
