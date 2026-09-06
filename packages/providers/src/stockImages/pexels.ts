import { loadEnv } from '@youtube-automation/core';

export interface StockImage {
  url: string;
  source: string;
}

/**
 * Pulls a handful of relevant free stock photos from Pexels
 * (https://www.pexels.com/api/ — free, no cost) for the Ken Burns visual
 * provider to animate. `query` is derived from the video topic.
 */
export async function fetchStockImages(query: string, count: number): Promise<StockImage[]> {
  const env = loadEnv();
  if (!env.PEXELS_API_KEY) {
    throw new Error('PEXELS_API_KEY is required for the ffmpeg-kenburns visual provider');
  }

  const url = new URL('https://api.pexels.com/v1/search');
  url.searchParams.set('query', query);
  url.searchParams.set('per_page', String(count));
  url.searchParams.set('orientation', 'portrait'); // Shorts are vertical

  const res = await fetch(url, {
    headers: { Authorization: env.PEXELS_API_KEY },
  });

  if (!res.ok) {
    throw new Error(`Pexels request failed: ${res.status} ${await res.text()}`);
  }

  const data = (await res.json()) as {
    photos: Array<{ src: { large2x: string } }>;
  };

  if (data.photos.length === 0) {
    throw new Error(`No stock images found for query: "${query}"`);
  }

  return data.photos.map((photo) => ({ url: photo.src.large2x, source: 'pexels' }));
}
