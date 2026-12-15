// One streaming interface over Claude, ChatGPT (OpenAI) and Gemini.
'use strict';

const { EFFORTS, apiEfforts } = require('./models');

const PROVIDERS = {
  claude: { label: 'Claude', vendor: 'Anthropic', defaultModel: 'claude-opus-5-5' },
  openai: { label: 'ChatGPT', vendor: 'OpenAI', defaultModel: 'gpt-5.5' },
  gemini: { label: 'Gemini', vendor: 'Google', defaultModel: 'gemini-3.8-flash' },
};

let _anthropic, _openai, _genai;
async function sdk(name) {
  if (name === 'claude') return (_anthropic ||= (await import('@anthropic-ai/sdk')).default);
  if (name === 'openai') return (_openai ||= (await import('openai')).default);
  if (name === 'gemini') return (_genai ||= (await import('@google/genai')).GoogleGenAI);
  throw new Error(`Unknown provider ${name}`);
}

// `browser`: the phone app calls these from its web view, with the key you gave that phone.
const clientOptions = (apiKey, browser) => ({ apiKey, ...(browser ? { dangerouslyAllowBrowser: true } : {}) });

// ---- Claude request shaping -------------------------------------------------
// Models where the server-side refusal fallback ("default" routing) is available.
const CLAUDE_FALLBACK = /^claude-(fable-5-[12]|mythos-5-[12]|opus-5-5|opus-5|sonnet-5-5)$/;

function claudeParams({ model, system, messages, effort, maxTokens }) {
  const params = {
    model,
    max_tokens: maxTokens,
    system,
    messages: messages.map((m) => ({
      role: m.role,
      content: m.images?.length
        ? [...m.images.map((im) => ({ type: 'image', source: { type: 'base64', media_type: im.mime, data: im.data } })), { type: 'text', text: m.content }]
        : m.content,
    })),
  };
  if (effort) params.output_config = { effort };
  if (CLAUDE_FALLBACK.test(model)) {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }
  return params;
}

// Collapse consecutive same-role turns and make sure the thread starts with the user.
// User turns keep their images ({ mime, data: base64 }).
function normalizeTurns(messages) {
  const out = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const text = String(m.content || '').trim() ? String(m.content) : '';
    const imgs = role === 'user' ? (m.images || []).filter((im) => im?.data && im.mime) : [];
    if (!text && !imgs.length) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) {
      if (text) last.content += last.content ? `\n\n${text}` : text;
      last.images.push(...imgs);
    } else out.push({ role, content: text, images: imgs });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  for (const t of out) {
    if (!t.content) t.content = t.images.length > 1 ? '(see the attached images)' : '(see the attached image)';
    if (!t.images.length) delete t.images;
  }
  return out;
}

const dataUrl = (im) => `data:${im.mime};base64,${im.data}`;

/**
 * Stream a reply. Calls onText(delta) as text arrives; resolves to
 * { text, model, stopReason, note }. `effort` is optional: without it, or on a model that
 * doesn't have that level, the model uses its own normal effort.
 */
async function streamChat({ provider, apiKey, model, system, messages, onText, signal, effort, maxTokens = 64000, browser = false }) {
  if (!apiKey) throw new Error(`Add your ${PROVIDERS[provider]?.vendor || provider} API key in Settings first.`);
  const turns = normalizeTurns(messages);
  if (!turns.length) throw new Error('Nothing to send.');
  if (!apiEfforts(provider, model).includes(effort)) effort = undefined;
  let text = '';
  const push = (t) => { if (t) { text += t; onText?.(t); } };

  if (provider === 'claude') {
    const Anthropic = await sdk('claude');
    const client = new Anthropic(clientOptions(apiKey, browser));
    const stream = client.beta.messages.stream(claudeParams({ model, system, messages: turns, effort, maxTokens }), { signal });
    let note = null;
    for await (const event of stream) {
      if (event.type === 'content_block_start' && event.content_block?.type === 'fallback') {
        note = `Continued by ${event.content_block.to?.model || 'a fallback model'}`;
        push('\n\n');
      } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        push(event.delta.text);
      }
    }
    const final = await stream.finalMessage();
    if (final.stop_reason === 'refusal') {
      note = 'Claude declined to answer this one.';
      if (!text) push('_Claude declined to answer this request._');
    }
    return { text, model: final.model || model, stopReason: final.stop_reason, note };
  }

  if (provider === 'openai') {
    const OpenAI = await sdk('openai');
    const client = new OpenAI(clientOptions(apiKey, browser));
    const stream = await client.chat.completions.create({
      model,
      stream: true,
      ...(effort ? { reasoning_effort: effort } : {}),
      messages: [{ role: 'system', content: system }, ...turns.map((t) => ({
        role: t.role,
        content: t.images
          ? [{ type: 'text', text: t.content }, ...t.images.map((im) => ({ type: 'image_url', image_url: { url: dataUrl(im) } }))]
          : t.content,
      }))],
    }, { signal });
    let stopReason = null;
    for await (const chunk of stream) {
      const choice = chunk.choices?.[0];
      push(choice?.delta?.content || '');
      if (choice?.finish_reason) stopReason = choice.finish_reason;
    }
    return { text, model, stopReason };
  }

  if (provider === 'gemini') {
    const GoogleGenAI = await sdk('gemini');
    const ai = new GoogleGenAI({ apiKey });
    const stream = await ai.models.generateContentStream({
      model,
      contents: turns.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [...(m.images || []).map((im) => ({ inlineData: { mimeType: im.mime, data: im.data } })), { text: m.content }],
      })),
      config: { systemInstruction: system, abortSignal: signal, ...(effort ? { thinkingConfig: { thinkingLevel: effort.toUpperCase() } } : {}) },
    });
    let stopReason = null;
    for await (const chunk of stream) {
      push(chunk.text || '');
      const fr = chunk.candidates?.[0]?.finishReason;
      if (fr) stopReason = fr;
    }
    return { text, model, stopReason };
  }

  throw new Error(`Unknown provider ${provider}`);
}

/** Non-streaming helper used by the distiller. Returns the reply text. */
async function complete(opts) {
  const res = await streamChat({ ...opts, onText: null, effort: opts.provider === 'claude' ? opts.effort || 'low' : undefined, maxTokens: opts.maxTokens || 16000 });
  return res.text;
}

/** List chat-capable models for a provider (live from its API): [{ id, name, efforts }]. */
async function listModels(provider, apiKey, { browser = false } = {}) {
  const list = await fetchModels(provider, apiKey, browser);
  return list.map((m) => ({ ...m, efforts: EFFORTS.filter((e) => apiEfforts(provider, m.id).includes(e)) }));
}

async function fetchModels(provider, apiKey, browser) {
  if (!apiKey) return [];
  if (provider === 'claude') {
    const Anthropic = await sdk('claude');
    const client = new Anthropic(clientOptions(apiKey, browser));
    const out = [];
    for await (const m of client.models.list({ limit: 100 })) out.push({ id: m.id, name: m.display_name || m.id });
    return out;
  }
  if (provider === 'openai') {
    const OpenAI = await sdk('openai');
    const client = new OpenAI(clientOptions(apiKey, browser));
    const out = [];
    // the -pro models only answer through a different API
    const skip = /(-pro$|audio|realtime|tts|transcribe|whisper|embedding|image|dall-e|moderation|search|computer-use|davinci|babbage|instruct|sora)/i;
    for await (const m of client.models.list()) {
      if (/^(gpt-|o\d|chatgpt-)/.test(m.id) && !skip.test(m.id) && !/\d{4}-\d{2}-\d{2}$/.test(m.id)) out.push({ id: m.id, name: m.id });
    }
    return out.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
  }
  if (provider === 'gemini') {
    const GoogleGenAI = await sdk('gemini');
    const ai = new GoogleGenAI({ apiKey });
    const out = [];
    const pager = await ai.models.list({ config: { pageSize: 200 } });
    for await (const m of pager) {
      const id = String(m.name || '').replace(/^models\//, '');
      const actions = m.supportedActions || [];
      if (/^gemini-/.test(id) && (!actions.length || actions.includes('generateContent')) && !/(embedding|tts|image|live|audio)/.test(id)) {
        out.push({ id, name: m.displayName || id });
      }
    }
    return out.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
  }
  return [];
}

function friendlyError(err) {
  const status = err?.status || err?.code;
  const msg = String(err?.message || err);
  if (err?.name === 'AbortError' || /aborted/i.test(msg)) return 'Stopped.';
  if (status === 401 || /invalid.*(api|x-api)[- ]?key|API key not valid|Incorrect API key/i.test(msg)) return 'That API key was rejected. Check it in Settings.';
  if (status === 429) return 'Rate limited by the provider. Try again in a moment.';
  if (status === 404) return 'That model was not found for your key. Pick another in Settings.';
  return msg.length > 400 ? msg.slice(0, 400) + '…' : msg;
}

module.exports = { PROVIDERS, streamChat, complete, listModels, friendlyError, normalizeTurns };
