import { Method, methods } from './methods';
import { crisisFlag, mentionsTopic, protection } from './sarah-response';

function text(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null;
}

function tags(raw: unknown, keys: string[]) {
  const unique = new Map<string, any>();
  for (const item of Array.isArray(raw) ? raw : [raw]) {
    const value = text(item) ?? keys.map((k) => text(item?.[k])).find(Boolean);
    for (const token of value?.split(/[，,、；;|/\\\n]/) ?? []) {
      const label = token.trim().replace(/^[\d.、)\s]+/, '');
      if (label && !unique.has(label)) unique.set(label, item);
    }
  }
  return Array.from(unique, ([label, item]) => ({ label, item }));
}

// Legacy /ai/nvc contract: the original six fields, unchanged.
export function nvc(data: any, transcription: string) {
  const feelings = tags(data.feelings ?? data.感受 ?? data.情绪, ['feeling', 'emotion', 'name', 'label']).map(
    ({ label, item }) => {
      const level = Number(item.intensity);
      return { feeling: label, intensity: [1, 2, 3, 4, 5].includes(level) ? level : 3 };
    },
  );
  const needs = tags(data.needs ?? data.需要 ?? data.需求, ['need', 'name', 'value']).map(
    ({ label, item }) => ({ need: label, reason: text(item.reason) ?? '' }),
  );
  const observation = text(data.observation ?? data.观察 ?? data.事实);
  if (!observation && !feelings.length && !needs.length) throw Error();
  const requests = data.requests ?? data.请求 ?? data.建议 ?? data.request;
  const method = text(data.recommended_method ?? data.recommendedMethod ?? data.推荐方法);
  return {
    observation: observation ?? transcription,
    feelings,
    needs,
    request: Array.isArray(requests) ? requests.map(text).filter(Boolean).join('\n') || null : text(requests),
    insight: text(data.insight ?? data.洞察),
    recommendedMethod: method && Object.keys(methods).includes(method) ? method : null,
    analyzedAt: new Date().toISOString(),
  };
}

// Legacy /ai/nvc crisis fallback: keep the original response shape and surface the
// protection copy in `observation` so existing clients can render it.
export function nvcProtection(topics: string[] = []) {
  return {
    observation: protection(topics),
    feelings: [],
    needs: [],
    request: null,
    insight: null,
    recommendedMethod: null,
    analyzedAt: new Date().toISOString(),
  };
}

// Coze sometimes serializes absent suggestions as the literal string "null".
function suggestionText(value: unknown): string | null {
  const trimmed = text(value);
  return trimmed?.toLowerCase() === 'null' ? null : trimmed;
}

// Sarah 2.0 NVC (explicit /ai/nvc-v2 route): legacy fields plus comfort, narrative and isCrisis.
export function nvcV2(data: any, transcription: string, topics: string[] = []) {
  if (crisisFlag(data)) {
    return {
      observation: '',
      feelings: [],
      needs: [],
      request: null,
      insight: null,
      recommendedMethod: null,
      comfort: protection(topics),
      isCrisis: true,
      analyzedAt: new Date().toISOString(),
    };
  }
  const comfort = text(data.comfort);
  const narrative = text(data.narrative);
  const feelings = tags(data.feelings ?? data.感受 ?? data.情绪, ['feeling', 'emotion', 'name', 'label']).map(
    ({ label, item }) => {
      const level = Number(item.intensity);
      return { feeling: label, intensity: [1, 2, 3, 4, 5].includes(level) ? level : 3 };
    },
  );
  const needs = tags(data.needs ?? data.需要 ?? data.需求, ['need', 'name', 'value']).map(
    ({ label, item }) => ({ need: label, reason: text(item.reason) ?? '' }),
  );
  const observation = text(data.observation ?? data.观察 ?? data.事实);
  if (!observation && !feelings.length && !needs.length) throw Error();
  const requests = data.requests ?? data.请求 ?? data.建议 ?? data.request;
  const method = text(data.recommended_method ?? data.recommendedMethod ?? data.推荐方法);
  return {
    ...(comfort && !mentionsTopic(comfort, topics) ? { comfort } : {}),
    ...(narrative && !mentionsTopic(narrative, topics) ? { narrative } : {}),
    isCrisis: false,
    observation: observation ?? transcription,
    feelings,
    needs,
    request: Array.isArray(requests)
      ? requests.map(suggestionText).filter(Boolean).join('\n') || null
      : suggestionText(requests),
    insight: suggestionText(data.insight ?? data.洞察),
    recommendedMethod: method && Object.keys(methods).includes(method) ? method : null,
    analyzedAt: new Date().toISOString(),
  };
}

export function daily(data: any, date: string, count: number) {
  const mood = text(data.mood_word);
  const sentence = text(data.one_sentence);
  const score = typeof data.score === 'number' ? data.score : Number(text(data.score) ?? NaN);
  if (!mood || !sentence || !Number.isFinite(score) || score < 0 || score > 10) throw Error();
  return {
    date,
    mood_word: mood,
    one_sentence: sentence,
    score: Math.round(score),
    record_count: count,
    generated_at: new Date().toISOString(),
    user_overridden: false,
  };
}

export function deep(data: any, type: Method) {
  const meta = methods[type];
  const { observed, truth } = data.analysis?.core ?? {};
  const response = data.response;
  const resonance = text(response?.resonance);
  const insight = text(response?.insight);
  const stuckPoint = text(observed?.value);
  if (!resonance && !insight && !stuckPoint) throw Error();
  const face = type === 'selfCompassion' ? (data.face === 'high' ? 'high' : 'low') : null;
  const high = face === 'high';
  const emotions = (data.analysis?.emotions ?? []).flatMap((item: any) => {
    const name = text(item?.name);
    const raw = typeof item?.intensity === 'number' ? item.intensity : 50;
    const intensity = Math.min(100, Math.max(0, Math.round(raw <= 10 ? raw * 10 : raw)));
    return name ? [{ name, intensity }] : [];
  });
  return {
    type,
    title: meta.title,
    methodLabel: meta.label,
    theorySource: meta.theory,
    overview: meta.overview,
    stuckPoint: stuckPoint ?? '',
    groundedUnderstanding: insight ?? '',
    oneSmallStep: text(response?.micro_action?.text) ?? '',
    steadySentence: text(response?.self_statement) ?? '',
    analyzedAt: new Date().toISOString(),
    face,
    enoughSignal: data.enough_signal !== false,
    resonance,
    emotions,
    observedValue: stuckPoint,
    truthValue: text(truth?.value),
    observedLabel: text(observed?.label) ?? (high ? '你匆匆带过的好' : meta.observedLabel),
    truthLabel: text(truth?.label) ?? (high ? '而这份好里' : meta.truthLabel),
    microActionKind: text(response?.micro_action?.kind) ?? (high ? 'savoring' : meta.kind),
  };
}
