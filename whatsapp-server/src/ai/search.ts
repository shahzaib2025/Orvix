import axios from 'axios';
import * as cheerio from 'cheerio';

export interface SearchResult {
  title: string;
  snippet: string;
  url: string;
}

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function extractRealUrl(raw: string): string {
  let url = raw;
  if (url.startsWith('//')) url = 'https:' + url;
  else if (url.startsWith('/') && !url.startsWith('//')) url = 'https://duckduckgo.com' + url;
  const uddgMatch = url.match(/uddg=(https?%3A[^&]+)/);
  if (uddgMatch) url = decodeURIComponent(uddgMatch[1]);
  return url;
}

export async function webSearch(query: string): Promise<SearchResult[]> {
  const url = 'https://html.duckduckgo.com/html/';

  const attempt = async (): Promise<SearchResult[]> => {
    const res = await axios.post(url, new URLSearchParams({ q: query }), {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: 15000,
      maxRedirects: 5,
      responseType: 'text',
    });

    const $ = cheerio.load(res.data);
    const results: SearchResult[] = [];
    const seen = new Set<string>();

    $('.result, .web-result, article[data-testid="result"]').each((_, el) => {
      const $el = $(el);

      const linkEl = $el
        .find('.result__title a, .result__a, h2.result__title a, h2 a')
        .first();
      const snippetEl = $el
        .find('.result__snippet, .result__snippet a, .snippet')
        .first();

      const title = linkEl.text().trim();
      const rawHref = linkEl.attr('href') || '';
      const snippet = snippetEl.text().trim();

      if (!title || !snippet) return;

      const href = extractRealUrl(rawHref);
      if (!href || seen.has(href)) return;
      seen.add(href);

      results.push({ title, snippet, url: href });
    });

    return results.slice(0, 10);
  };

  try {
    return await attempt();
  } catch (e: any) {
    console.error('[Search] DuckDuckGo error:', e.message || e);
    try {
      await new Promise((r) => setTimeout(r, 1000));
      return await attempt();
    } catch (e2: any) {
      console.error('[Search] DuckDuckGo retry failed:', e2.message || e2);
      throw new Error('Web search failed: ' + (e2.message || 'Unknown error'));
    }
  }
}
