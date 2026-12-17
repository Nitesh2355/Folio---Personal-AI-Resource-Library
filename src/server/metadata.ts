import dns from 'dns/promises';
import net from 'net';
import type { ResourceType } from '../shared/types.ts';

const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 6000;
const MAX_HTML_BYTES = 512 * 1024;

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 & 192.0.2.0/24
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local fc00::/7
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true; // link-local fe80::/10
  }
  if (lower.startsWith('ff')) return true; // multicast
  if (lower.startsWith('::ffff:')) {
    const v4Part = lower.slice('::ffff:'.length);
    if (net.isIPv4(v4Part)) {
      return isPrivateIPv4(v4Part);
    }
  }
  return false;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateIPv6(ip);
  return true;
}

export function normalizeResourceUrl(rawUrl: string): {
  url: string;
  normalizedUrl: string;
  domain: string;
} {
  let candidate = rawUrl.trim();
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Please enter a valid HTTP or HTTPS URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not allowed.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Local or internal network URLs are not allowed.');
  }

  if (net.isIP(hostname) && isPrivateIp(hostname)) {
    throw new Error('Private or loopback IP addresses are not allowed.');
  }

  // Strip common tracking query parameters for duplicate detection
  const cleanUrl = new URL(parsed.toString());
  const trackingParams = [
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_term',
    'utm_content',
    'fbclid',
    'gclid',
    'igshid',
    'si',
    'ref',
  ];
  for (const param of trackingParams) {
    cleanUrl.searchParams.delete(param);
  }
  cleanUrl.hash = '';

  const normalizedPathname = cleanUrl.pathname.replace(/\/+$/, '') || '/';
  const normalizedUrl = `${cleanUrl.protocol}//${cleanUrl.hostname.toLowerCase()}${
    cleanUrl.port ? `:${cleanUrl.port}` : ''
  }${normalizedPathname}${cleanUrl.search}`.toLowerCase();

  const domain = hostname.replace(/^www\./, '');

  return {
    url: parsed.toString(),
    normalizedUrl,
    domain,
  };
}

async function assertSafeHost(parsed: URL): Promise<void> {
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Restricted host cannot be fetched.');
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error('Private IP address cannot be fetched.');
    }
    return;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Could not resolve hostname.');
  }
  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error('Target host resolves to a restricted network address.');
    }
  }
}

export function detectResourceType(url: string, domain: string, title = '', description = ''): ResourceType {
  const lowerDomain = domain.toLowerCase();
  const lowerUrl = url.toLowerCase();
  const combined = `${title} ${description}`.toLowerCase();

  if (lowerDomain === 'github.com' || lowerDomain.endsWith('.github.com') || lowerDomain === 'gitlab.com') {
    return 'github_repo';
  }
  if (lowerDomain === 'youtube.com' || lowerDomain === 'youtu.be' || lowerDomain === 'm.youtube.com') {
    return 'youtube_video';
  }
  if (lowerDomain === 'instagram.com' || lowerDomain === 'instagr.am') {
    return 'instagram_link';
  }
  if (
    lowerDomain.includes('medium.com') ||
    lowerDomain.includes('substack.com') ||
    lowerDomain.includes('dev.to') ||
    lowerDomain.includes('hashnode.dev') ||
    lowerUrl.includes('/blog/') ||
    lowerUrl.includes('/article/')
  ) {
    return 'article';
  }
  if (
    lowerUrl.includes('/docs') ||
    lowerUrl.includes('/tutorial') ||
    lowerUrl.includes('/guide') ||
    combined.includes('tutorial') ||
    combined.includes('step-by-step')
  ) {
    return 'tutorial';
  }
  if (
    lowerDomain.includes('openai.com') ||
    lowerDomain.includes('anthropic.com') ||
    lowerDomain.includes('huggingface.co') ||
    lowerDomain.includes('replicate.com') ||
    lowerDomain.includes('perplexity.ai') ||
    lowerDomain.endsWith('.ai') ||
    /\b(ai|llm|gpt|copilot|agent|diffusion|whisper|transcribe)\b/i.test(combined)
  ) {
    return 'ai_tool';
  }
  return 'website';
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaTag(html: string, attrName: 'property' | 'name', attrValue: string): string | null {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern1 = new RegExp(
    `<meta[^>]*${attrName}\\s*=\\s*["']${escaped}["'][^>]*content\\s*=\\s*["']([^"']*)["'][^>]*>`,
    'i'
  );
  const pattern2 = new RegExp(
    `<meta[^>]*content\\s*=\\s*["']([^"']*)["'][^>]*${attrName}\\s*=\\s*["']${escaped}["'][^>]*>`,
    'i'
  );
  const match = html.match(pattern1) || html.match(pattern2);
  return match?.[1] ? decodeHtmlEntities(match[1]) : null;
}

function extractTitleTag(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match?.[1] ? decodeHtmlEntities(match[1]) : null;
}

async function safeFetchText(initialUrl: string): Promise<{ html: string; finalUrl: string } | null> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Redirected to disallowed protocol.');
    }
    await assertSafeHost(parsed);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'FolioMetadataBot/1.0 (+https://folio.app)',
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) {
          return null;
        }
        currentUrl = new URL(location, parsed).toString();
        continue;
      }

      if (!response.ok) {
        return null;
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/html') && !contentType.includes('application/json') && !contentType.includes('text/plain')) {
        return null;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        return { html: '', finalUrl: parsed.toString() };
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      while (total < MAX_HTML_BYTES) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(value);
        total += value.byteLength;
      }
      reader.cancel().catch(() => {});

      const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      return { html: buffer.toString('utf8'), finalUrl: parsed.toString() };
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export interface RawMetadataResult {
  url: string;
  normalizedUrl: string;
  domain: string;
  title: string;
  description: string;
  siteName?: string;
  author?: string;
  resourceType: ResourceType;
  limitedMetadata: boolean;
  limitedReason?: string;
}

export async function extractUrlMetadata(rawUrl: string): Promise<RawMetadataResult> {
  const { url, normalizedUrl, domain } = normalizeResourceUrl(rawUrl);
  const initialType = detectResourceType(url, domain);

  // Special handling for YouTube oEmbed (fast, reliable public metadata without pretending to watch video)
  if (initialType === 'youtube_video') {
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
      const oembedResult = await safeFetchText(oembedUrl);
      if (oembedResult?.html) {
        const parsed = JSON.parse(oembedResult.html) as { title?: string; author_name?: string };
        if (parsed.title) {
          return {
            url,
            normalizedUrl,
            domain,
            title: parsed.title,
            description: parsed.author_name ? `YouTube video by ${parsed.author_name}.` : '',
            siteName: 'YouTube',
            author: parsed.author_name,
            resourceType: 'youtube_video',
            limitedMetadata: true,
            limitedReason:
              'Retrieved public YouTube title and channel name. Video contents are not transcribed automatically - add a short description or notes if helpful.',
          };
        }
      }
    } catch {
      // Fallback to HTML or manual entry
    }
  }

  // Instagram strictly gates Reel/post content behind login; never fabricate analysis
  if (initialType === 'instagram_link') {
    try {
      const fetched = await safeFetchText(url);
      const ogTitle = fetched ? extractMetaTag(fetched.html, 'property', 'og:title') : null;
      const ogDesc = fetched ? extractMetaTag(fetched.html, 'property', 'og:description') : null;
      const cleanTitle =
        ogTitle && !/^instagram$/i.test(ogTitle.trim()) && !/login/i.test(ogTitle) ? ogTitle : '';
      return {
        url,
        normalizedUrl,
        domain,
        title: cleanTitle || 'Instagram Resource',
        description: ogDesc && !/create an account or log in/i.test(ogDesc) ? ogDesc : '',
        siteName: 'Instagram',
        resourceType: 'instagram_link',
        limitedMetadata: true,
        limitedReason:
          'Instagram restricts automated access to Reel and post content. Enter a quick title and description so you can find it later.',
      };
    } catch {
      return {
        url,
        normalizedUrl,
        domain,
        title: 'Instagram Resource',
        description: '',
        siteName: 'Instagram',
        resourceType: 'instagram_link',
        limitedMetadata: true,
        limitedReason:
          'Instagram restricts automated metadata fetching. Add a title and short description manually.',
      };
    }
  }

  // GitHub public API metadata for clean repo titles & descriptions
  if (domain === 'github.com') {
    const parsedUrl = new URL(url);
    const segments = parsedUrl.pathname.split('/').filter(Boolean);
    if (segments.length >= 2) {
      const [owner, repo] = segments;
      try {
        const ghResult = await safeFetchText(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
        if (ghResult?.html) {
          const data = JSON.parse(ghResult.html) as {
            full_name?: string;
            description?: string;
            topics?: string[];
            language?: string;
            stargazers_count?: number;
          };
          if (data.full_name) {
            return {
              url,
              normalizedUrl,
              domain,
              title: data.full_name,
              description: [data.description || '', data.language ? `Language: ${data.language}.` : '', data.topics?.length ? `Topics: ${data.topics.slice(0, 8).join(', ')}.` : '', typeof data.stargazers_count === 'number' ? `GitHub stars: ${data.stargazers_count}.` : ''].filter(Boolean).join(' ').slice(0, 600),
              siteName: 'GitHub',
              author: owner,
              resourceType: 'github_repo',
              limitedMetadata: false,
            };
          }
        }
      } catch {
        // Fall through to standard HTML parsing
      }
    }
  }

  // Standard HTML metadata extraction with SSRF protection
  try {
    const fetched = await safeFetchText(url);
    if (!fetched || !fetched.html) {
      return {
        url,
        normalizedUrl,
        domain,
        title: domain,
        description: '',
        resourceType: initialType,
        limitedMetadata: true,
        limitedReason:
          'Could not read metadata from this page (it may block automated requests). You can fill in the details manually.',
      };
    }

    const html = fetched.html;
    const ogTitle = extractMetaTag(html, 'property', 'og:title');
    const twitterTitle = extractMetaTag(html, 'name', 'twitter:title');
    const titleTag = extractTitleTag(html);
    const title = (ogTitle || twitterTitle || titleTag || domain).slice(0, 200);

    const ogDesc = extractMetaTag(html, 'property', 'og:description');
    const twitterDesc = extractMetaTag(html, 'name', 'twitter:description');
    const metaDesc = extractMetaTag(html, 'name', 'description');
    const description = (ogDesc || twitterDesc || metaDesc || '').slice(0, 600);

    const siteName = extractMetaTag(html, 'property', 'og:site_name') || undefined;
    const author = extractMetaTag(html, 'name', 'author') || undefined;
    const resourceType = detectResourceType(url, domain, title, description);

    return {
      url,
      normalizedUrl,
      domain,
      title,
      description,
      siteName,
      author,
      resourceType,
      limitedMetadata: !description && title === domain,
      limitedReason:
        !description && title === domain
          ? 'Limited metadata was available on this page. Review and refine the title and description below.'
          : undefined,
    };
  } catch {
    return {
      url,
      normalizedUrl,
      domain,
      title: domain,
      description: '',
      resourceType: initialType,
      limitedMetadata: true,
      limitedReason:
        'Metadata extraction was unavailable for this link. Enter the resource details manually below.',
    };
  }
}
