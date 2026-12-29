// Preload with node --require only for a local contract test against an isolated database.
const { randomBytes } = require('node:crypto');
const env = process.env;
if (env.NODE_ENV !== 'test' || new URL(env.DATABASE_URL).hostname !== '127.0.0.1') {
  throw Error('Requires NODE_ENV=test and a loopback PostgreSQL test database');
}
env.LISTEN_HOST = '127.0.0.1';
env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
env.JWT_REFRESH_SECRET = randomBytes(32).toString('hex');
env.TRUSTED_PROXY_CIDRS = '';

const agents = ['NVC', 'NVC_V2', 'SARAH_COMFORT', 'DAILY_SUMMARY', 'DAILY_SUMMARY_V2', 'DEEP_ANALYSIS', 'DEEP_CBT', 'DEEP_ACT', 'DEEP_DBT', 'DEEP_BA'];
for (const [i, name] of agents.entries()) {
  env['COZE_' + name + '_BASE_URL'] = 'https://example-' + i + '.coze.site';
  env['COZE_' + name + '_PROJECT_ID'] = String(i + 1);
  env['COZE_' + name + '_API_TOKEN'] = 'local-only';
}

globalThis.fetch = async (url, init) => {
  const { project_id: id } = JSON.parse(init.body);
  if (url.hostname !== 'example-' + (id - 1) + '.coze.site') throw Error('No external calls');
  const result = {
    NVC: {
      observation: '傍晚散步了十分钟。',
      feelings: [{ feeling: '平静', intensity: 4 }],
      needs: [{ need: '休息', reason: '想放松一下' }],
      recommended_method: 'gentleRecovery',
    },
    NVC_V2: {
      observation: '傍晚散步了十分钟。',
      feelings: [{ feeling: '平静', intensity: 4 }],
      needs: [{ need: '休息', reason: '想放松一下' }],
      recommended_method: 'gentleRecovery',
      comfort: '忙了一天，傍晚能出门走十分钟，听起来像是终于给自己留了一点空隙。我也想陪你在这份平静里多待一会儿。',
      narrative: '我听你说，傍晚出去走了十分钟，心里跟着静下来了一点。也许你今天盼着的，就是这一小段不用赶时间、可以按自己步子往前走的空当。',
      isCrisis: false,
    },
    SARAH_COMFORT: { reply: '我听见你的为难了。先停一停，给自己一点喘息的时间。', isCrisis: false },
    DAILY_SUMMARY: { mood_word: '放松', one_sentence: '我记住了你傍晚出门散步的那十分钟。脚步放慢了，心也跟着静了些，今天的这点轻松值得留下来。', score: 8 },
    DAILY_SUMMARY_V2: { mood_word: '放松', one_sentence: '我记住了你傍晚出门散步的那十分钟。脚步放慢了，心也跟着静了些，今天的这点轻松值得留下来。', score: 8 },
  }[agents[id - 1]] ?? {
    analysis: {
      core: { observed: { value: '最近总是忙到很晚' }, truth: { value: '你也需要休息' } },
      emotions: [{ name: '平静', intensity: 7 }],
    },
    response: {
      resonance: '这段散步的时间很难得。',
      insight: '你在给自己留时间。',
      micro_action: { text: '明天也留十分钟散步。' },
      self_statement: '我可以慢一点。',
    },
  };
  const event = { type: 'answer', content: { answer: JSON.stringify(result) } };
  return new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n');
};
