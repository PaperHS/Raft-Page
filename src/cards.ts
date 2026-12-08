/**
 * Raft question cards (`question:ask` action cards). An agent asks a person one to four questions; the person
 * answers on the card and Raft posts the answers back to the agent. Raft keeps the card on the message as
 * `actionMetadata`; the answer is sent with POST /api/actions/<message id>/execute, the same call Raft web makes.
 */

export type CardState = 'prepared' | 'executed' | 'expired' | 'withdrawn' | 'frozen' | 'reconfirm_required' | string;

export interface ChoiceOption { value: string; label: string; description?: string }

export type CardField =
  | { type: 'Choice'; name: string; label: string; description?: string; required: boolean; multiple: boolean;
      minItems?: number; maxItems?: number; options: ChoiceOption[]; other?: { label: string; placeholder?: string; maxLength: number } }
  | { type: 'TextInput' | 'TextArea'; name: string; label: string; description?: string; placeholder?: string; required: boolean; maxLength: number };

/** `id` is the card's form key; Raft takes the answer as { id, values }. */
export interface CardForm { id: string; title: string; submitLabel: string; description?: string; fields: CardField[] }

export interface QuestionCard {
  messageId: string;
  state: CardState;
  /** As Raft sent it; sent back unchanged (left out when Raft sent none, as Raft web does). */
  confirmationVersion?: number;
  title: string;
  reason?: string;
  expiresAt?: string;
  /** Who answers: one person (by user ID and handle), or anyone in the channel. */
  addressee: { kind: 'user'; userId: string; handle: string } | { kind: 'anyone' };
  form: CardForm;
  answeredBy?: string;
  answeredAt?: string;
}

/** A field's value as Raft takes it: text for a text question, chosen option values (and Other… text) for a choice. */
export type FieldValue = string | { selected: string[]; other?: string };
export type FormValues = Record<string, FieldValue>;

/** Raft's reserved option value for the Other… text. */
export const OTHER = 'other';

function record(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try { return record(JSON.parse(value)); } catch { return null; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
const plain = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined;

/**
 * Card text is either a string or Raft's localized text: { key, text: { en, zh-cn, … }, params } with {name}
 * placeholders and {{ }} for a literal brace (action-card.v1). Picks the reader's language, else English.
 */
/** Names for people and agents named in card text by ID; set while a card is read. */
let entityName: (id: string) => string | undefined = () => undefined;

export function localized(value: unknown, language = currentLanguage()): string | undefined {
  if (typeof value === 'string') return plain(value);
  const entry = record(value);
  const texts = record(entry?.text);
  if (!texts) return undefined;
  const lang = language.toLowerCase();
  const base = lang.split('-')[0];
  const pick = [lang, base, ...Object.keys(texts).filter(key => key.split('-')[0] === base), 'en']
    .map(key => texts[key]).find(candidate => typeof candidate === 'string' && candidate.trim()) as string | undefined;
  const template = pick ?? Object.values(texts).find(candidate => typeof candidate === 'string') as string | undefined;
  if (!template) return undefined;
  const params = record(entry?.params) ?? {};
  const out = template.replace(/\{\{|\}\}|\{([a-zA-Z][a-zA-Z0-9_]{0,31})\}/g, (match, name: string | undefined) => {
    if (!name) return match[0];
    const param = params[name];
    if (typeof param === 'string' || typeof param === 'number') return String(param);
    const entity = record(param);
    const id = plain(entity?.id);
    return (id && entityName(id)) ?? plain(entity?.fallback) ?? match;
  });
  return plain(out);
}

function currentLanguage(): string {
  const nav = (globalThis as { navigator?: { language?: string } }).navigator;
  return nav?.language || 'en';
}

const text = (value: unknown): string | undefined => localized(value);
const count = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** The question card on a message, or null when the message carries none (or another kind of action card). */
export function questionCard(message: { id: string; raw?: unknown }, names?: (id: string) => string | undefined): QuestionCard | null {
  entityName = names ?? (() => undefined);
  try { return readCard(message); } finally { entityName = () => undefined; }
}

function readCard(message: { id: string; raw?: unknown }): QuestionCard | null {
  const raw = record(message.raw);
  const metadata = record(raw?.actionMetadata ?? record(raw?.metadata)?.actionMetadata);
  const action = record(metadata?.action);
  if (!metadata || !action || action.type !== 'question:ask') return null;
  const form = cardForm(metadata) ?? questionsForm(action);
  if (!form) return null;
  const addressee = record(action.addressee);
  const userId = text(addressee?.userId);
  return {
    messageId: message.id,
    state: text(metadata.state) ?? 'prepared',
    ...(count(metadata.confirmationVersion) !== undefined ? { confirmationVersion: count(metadata.confirmationVersion) } : {}),
    title: text(cardSpec(metadata)?.title) ?? form.title,
    ...(text(action.reason) ? { reason: text(action.reason) } : {}),
    ...(text(metadata.expiresAt) ? { expiresAt: text(metadata.expiresAt) } : {}),
    addressee: addressee?.kind === 'user' && userId ? { kind: 'user', userId, handle: text(addressee.handle) ?? '' } : { kind: 'anyone' },
    form,
    ...(text(metadata.executedByUserName) ? { answeredBy: text(metadata.executedByUserName) } : {}),
    ...(text(metadata.executedAt) ? { answeredAt: text(metadata.executedAt) } : {}),
  };
}

/** Raft web reads the card from `metadata.presentation.card` (action-card.v1). */
function cardSpec(metadata: Record<string, unknown>): Record<string, unknown> | null {
  return record(record(metadata.presentation)?.card) ?? record(metadata.card);
}

/** The form Raft built for the card (action-card.v1 `forms`): the exact fields and names it expects back. */
function cardForm(metadata: Record<string, unknown>): CardForm | null {
  const forms = record(cardSpec(metadata)?.forms);
  for (const [id, value] of Object.entries(forms ?? {})) {
    const form = record(value);
    const fields = Array.isArray(form?.fields) ? form.fields.map(field).filter((item): item is CardField => item !== null) : [];
    if (form && fields.length && fields.length === (form.fields as unknown[]).length) {
      return { id, title: text(form.title) ?? 'Question', submitLabel: text(form.submitLabel) ?? 'Answer',
        ...(text(form.description) ? { description: text(form.description) } : {}), fields };
    }
  }
  return null;
}

function field(value: unknown): CardField | null {
  const item = record(value);
  const name = text(item?.name);
  if (!item || !name) return null;
  const label = text(item.label) ?? name;
  const description = text(item.description);
  const common = { name, label, ...(description ? { description } : {}), required: item.required !== false };
  if (item.type === 'Choice') {
    const options = Array.isArray(item.options) ? item.options.flatMap(option => {
      const entry = record(option);
      const optionValue = text(entry?.value);
      return entry && optionValue ? [{ value: optionValue, label: text(entry.label) ?? optionValue,
        ...(text(entry.description) ? { description: text(entry.description) } : {}) }] : [];
    }) : [];
    if (!options.length) return null;
    const other = record(item.other);
    return { type: 'Choice', ...common, multiple: item.multiple === true,
      ...(count(item.minItems) ? { minItems: count(item.minItems) } : {}),
      ...(count(item.maxItems) ? { maxItems: count(item.maxItems) } : {}),
      options,
      ...(other ? { other: { label: text(other.label) ?? 'Other…', ...(text(other.placeholder) ? { placeholder: text(other.placeholder) } : {}),
        maxLength: count(other.maxLength) ?? 500 } } : {}) };
  }
  if (item.type === 'TextInput' || item.type === 'TextArea') {
    return { type: item.type, ...common, ...(text(item.placeholder) ? { placeholder: text(item.placeholder) } : {}),
      maxLength: count(item.maxLength) ?? (item.type === 'TextArea' ? 2000 : 200) };
  }
  return null;
}

/** Fallback when Raft sent no form: one field per question, named by its id. */
function questionsForm(action: Record<string, unknown>): CardForm | null {
  const questions = Array.isArray(action.questions) ? action.questions.map(record) : [];
  const fields: CardField[] = [];
  for (const question of questions) {
    const id = text(question?.id);
    if (!question || !id) return null;
    const label = text(question.text) ?? id;
    const description = text(question.description);
    const common = { name: id, label, ...(description ? { description } : {}), required: question.required !== false };
    if (question.kind === 'text') {
      fields.push({ type: question.multiline === false ? 'TextInput' : 'TextArea', ...common, maxLength: count(question.maxLength) ?? 2000 });
      continue;
    }
    const options = Array.isArray(question.options) ? question.options.flatMap(option => {
      const entry = record(option);
      const value = text(entry?.value);
      return entry && value ? [{ value, label: text(entry.label) ?? value }] : [];
    }) : [];
    if (!options.length) return null;
    const other = record(question.other);
    fields.push({ type: 'Choice', ...common, multiple: question.kind === 'multiple',
      ...(count(question.minItems) ? { minItems: count(question.minItems) } : {}),
      ...(count(question.maxItems) ? { maxItems: count(question.maxItems) } : {}),
      options,
      // Every choice with two or more options offers Other…; a single option is a confirm button.
      ...(options.length > 1 ? { other: { label: 'Other…', ...(text(other?.placeholder) ? { placeholder: text(other?.placeholder) } : {}),
        maxLength: count(other?.maxLength) ?? 500 } } : {}) });
  }
  return fields.length ? { id: 'answer', title: 'Question', submitLabel: 'Answer', fields } : null;
}

/** A one-option question is a confirm button: pressing it is the answer. */
export function isConfirm(form: CardForm): boolean {
  return form.fields.length === 1 && form.fields[0].type === 'Choice' && form.fields[0].options.length === 1 && !form.fields[0].other;
}

/** True when the signed-in person may answer: the card asks them, or anyone in the channel. */
export function canAnswer(card: QuestionCard, userId: string | undefined): boolean {
  if (card.state !== 'prepared') return false;
  if (card.expiresAt && Date.parse(card.expiresAt) <= Date.now()) return false;
  return card.addressee.kind === 'anyone' || (!!userId && card.addressee.userId.toLowerCase() === userId.toLowerCase());
}

export function emptyValues(form: CardForm): FormValues {
  return Object.fromEntries(form.fields.map(item => [item.name, item.type === 'Choice' ? { selected: [] } : '']));
}

/** Problems that keep the answer from being sent, by field name (empty when it can be sent). */
export function problems(form: CardForm, values: FormValues): Record<string, string> {
  const found: Record<string, string> = {};
  for (const item of form.fields) {
    const value = values[item.name];
    if (item.type === 'Choice') {
      const choice = typeof value === 'object' ? value : { selected: [] };
      const picked = choice.selected.length;
      if (choice.selected.includes(OTHER) && !choice.other?.trim()) found[item.name] = 'Write your answer for Other…';
      else if (item.required && picked === 0) found[item.name] = item.multiple ? 'Pick at least one.' : 'Pick one.';
      else if (item.multiple && item.minItems && picked > 0 && picked < item.minItems) found[item.name] = `Pick at least ${item.minItems}.`;
      else if (item.multiple && item.maxItems && picked > item.maxItems) found[item.name] = `Pick at most ${item.maxItems}.`;
      else if (choice.other && choice.other.length > (item.other?.maxLength ?? 500)) found[item.name] = 'This answer is too long.';
    } else {
      const answer = typeof value === 'string' ? value.trim() : '';
      if (item.required && !answer) found[item.name] = 'Write an answer.';
      else if (answer.length > item.maxLength) found[item.name] = `At most ${item.maxLength} characters.`;
    }
  }
  return found;
}

/** The values as Raft takes them: Other… text only when Other… is picked, text trimmed. */
export function payload(form: CardForm, values: FormValues): FormValues {
  return Object.fromEntries(form.fields.map(item => {
    const value = values[item.name];
    if (item.type !== 'Choice') return [item.name, typeof value === 'string' ? value.trim() : ''];
    const choice = typeof value === 'object' ? value : { selected: [] };
    const other = choice.selected.includes(OTHER) ? choice.other?.trim() : undefined;
    return [item.name, other ? { selected: choice.selected, other } : { selected: choice.selected.filter(entry => entry !== OTHER) }];
  }));
}

/** What was answered, as [question, answer] pairs in the person's words (option labels, Other… text, text). */
export function answerSummary(form: CardForm, values: FormValues): [string, string][] {
  return form.fields.flatMap((item): [string, string][] => {
    const value = values[item.name];
    if (item.type !== 'Choice') return typeof value === 'string' && value ? [[item.label, value]] : [];
    if (typeof value !== 'object') return [];
    const words = value.selected.map(selected => selected === OTHER ? value.other ?? '' : item.options.find(option => option.value === selected)?.label ?? selected).filter(Boolean);
    return words.length ? [[item.label, words.join(', ')]] : [];
  });
}
