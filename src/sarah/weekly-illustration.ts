import type { Prisma } from '@prisma/client';

const themes = [
  { pattern: /欣喜|(?<!不)(?:开心|快乐|幸福|愉快|满足)|喜悦|温暖|兴奋|惊喜|旅行|旅游|高光|感动/, images: [8, 16] },
  { pattern: /疲惫|疲倦|累|压力|截止|赶工|加班|熬夜|焦虑|紧张|失眠|deadline/i, images: [6, 19] },
  { pattern: /委屈|低落|不开心|不快乐|不愉快|难过|失落|伤心|悲伤|孤独|想哭|沮丧|心酸|安抚|难受/, images: [2, 4] },
  { pattern: /平静|平和|安静|日常|书写|梳理|放松|安宁|踏实/, images: [3, 13] },
];

type WeeklyRecord = { moods: Prisma.JsonValue; nvc: Prisma.JsonValue; transcription: string };

function labels(items: Prisma.JsonValue | undefined) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    if (typeof item === 'string') return item;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return '';
    return item.feeling ?? item.label ?? item.name;
  }).filter((item): item is string => typeof item === 'string');
}

export function weeklyIllustration(records: WeeklyRecord[]) {
  const votes = themes.map(() => 0);
  for (const { moods, nvc, transcription } of records) {
    if (!transcription.trim()) continue;
    const feelings = nvc && typeof nvc === 'object' && !Array.isArray(nvc) ? nvc.feelings : null;
    const tags = [...labels(moods), ...labels(feelings)].join(' ');
    // Prefer explicit tags. Each note votes at most once per theme.
    const source = themes.some(({ pattern }) => pattern.test(tags)) ? tags : transcription;
    themes.forEach(({ pattern }, index) => {
      if (pattern.test(source)) votes[index]++;
    });
  }
  const best = Math.max(...votes);
  if (!best) return undefined;
  const { images } = themes[votes.indexOf(best)];
  return images[Math.floor(Math.random() * images.length)];
}
