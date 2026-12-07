export interface ScrapedMeta {
  title: string;
  description: string;
  keywords: string[];
  ogImage: string;
  favicon: string;
  language: string;
}

export interface ScrapedProduct {
  name: string;
  price: string;
  currency: string;
  description: string;
  imageUrl: string;
  images: string[];
  category: string;
  sku: string;
  stock: string;
  variants: { name: string; price?: string }[];
  url: string;
}

export interface ScrapedBusinessInfo {
  name: string;
  tagline: string;
  description: string;
  logo: string;
  phone: string[];
  email: string[];
  address: string;
  hours: string;
  website: string;
  socialLinks: { platform: string; url: string }[];
}

export interface ScrapedFaq {
  question: string;
  answer: string;
  category: string;
}

export interface ScrapedContact {
  type: 'phone' | 'email' | 'address' | 'social';
  value: string;
  label: string;
}

export interface ScrapedBlogPost {
  title: string;
  url: string;
  publishDate: string;
  author: string;
  excerpt: string;
  contentPreview: string;
  category: string;
  imageUrl: string;
  tags: string[];
}

export interface ScrapedCategory {
  name: string;
  url: string;
  count: number;
}

export interface ScrapedPage {
  url: string;
  title: string;
  headings: string[];
  textSnippets: string[];
  links: { text: string; url: string }[];
  images: { src: string; alt: string }[];
}

export interface ScrapedStructuredData {
  type: string;
  data: any;
}

export interface ScrapeResult {
  id: string;
  targetUrl: string;
  status: 'running' | 'complete' | 'error';
  progress: number;
  error?: string;
  pagesScanned: number;
  totalPages: number;
  startedAt: string;
  completedAt?: string;
  meta: ScrapedMeta | null;
  products: ScrapedProduct[];
  blogs: ScrapedBlogPost[];
  businessInfo: ScrapedBusinessInfo | null;
  faqs: ScrapedFaq[];
  contacts: ScrapedContact[];
  categories: ScrapedCategory[];
  internalLinks: { text: string; url: string }[];
  images: { src: string; alt: string }[];
  structuredData: ScrapedStructuredData[];
  pages: ScrapedPage[];
  rawTextSample: string;
}

export type ScrapeProgressCallback = (progress: number, message: string, scrapeId: string) => void;
