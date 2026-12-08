import test from 'node:test';
import assert from 'node:assert/strict';
import { OTHER, canAnswer, emptyValues, isConfirm, payload, problems, questionCard } from '../src/cards';

const action = {
  type: 'question:ask', reason: 'Release is ready.',
  addressee: { kind: 'user', userId: 'U-1', handle: 'paperhs' },
  questions: [
    { id: 'window', kind: 'single', text: 'Which window?', options: [{ value: 'tue', label: 'Tue' }, { value: 'wed', label: 'Wed' }] },
    { id: 'notes', kind: 'text', text: 'Anything else?', required: false },
  ],
};
const future = new Date(Date.now() + 3600_000).toISOString();

test('reads a question card from actionMetadata, using the questions when Raft sent no form', () => {
  const card = questionCard({ id: 'M1', raw: { actionMetadata: { action, state: 'prepared', confirmationVersion: 3, expiresAt: future } } });
  assert.ok(card);
  assert.equal(card.confirmationVersion, 3);
  assert.deepEqual(card.addressee, { kind: 'user', userId: 'U-1', handle: 'paperhs' });
  assert.deepEqual(card.form.fields.map(field => [field.type, field.name, field.required]), [['Choice', 'window', true], ['TextArea', 'notes', false]]);
  const choice = card.form.fields[0];
  assert.ok(choice.type === 'Choice' && choice.other, 'a choice with two options offers Other…');
  assert.equal(canAnswer(card, 'u-1'), true);
  assert.equal(canAnswer(card, 'U-2'), false);
});

test('prefers the form Raft built for the card, with its field names', () => {
  const card = questionCard({ id: 'M2', raw: { actionMetadata: JSON.stringify({ action, state: 'prepared', confirmationVersion: 1,
    presentation: { card: { title: 'Two questions', forms: { answer: { title: 'Answer', submitLabel: 'Send answers', fields: [
      { type: 'Choice', name: 'q_window', label: 'Which window?', required: true, multiple: false, options: [{ value: 'tue', label: 'Tue' }], },
    ] } } } } }) } });
  assert.ok(card);
  assert.equal(card.title, 'Two questions');
  assert.equal(card.form.submitLabel, 'Send answers');
  assert.equal(card.form.fields[0].name, 'q_window');
  assert.equal(isConfirm(card.form), true, 'one option and no Other… is a confirm button');
});

test('other action cards and plain messages carry no question card', () => {
  assert.equal(questionCard({ id: 'M3', raw: { content: 'hi' } }), null);
  assert.equal(questionCard({ id: 'M4', raw: { actionMetadata: { action: { type: 'channel:create' }, state: 'prepared' } } }), null);
});

test('answered, expired and anyone cards', () => {
  const answered = questionCard({ id: 'M5', raw: { actionMetadata: { action, state: 'executed', executedByUserName: 'paperhs' } } });
  assert.equal(answered?.answeredBy, 'paperhs');
  assert.equal(canAnswer(answered!, 'U-1'), false);
  const expired = questionCard({ id: 'M6', raw: { actionMetadata: { action, state: 'prepared', expiresAt: new Date(Date.now() - 1000).toISOString() } } });
  assert.equal(canAnswer(expired!, 'U-1'), false);
  const anyone = questionCard({ id: 'M7', raw: { actionMetadata: { action: { ...action, addressee: { kind: 'anyone' } }, state: 'prepared' } } });
  assert.equal(canAnswer(anyone!, 'U-9'), true);
});

test('checks answers and builds the values Raft takes', () => {
  const card = questionCard({ id: 'M1', raw: { actionMetadata: { action, state: 'prepared' } } })!;
  const values = emptyValues(card.form);
  assert.deepEqual(Object.keys(problems(card.form, values)), ['window'], 'the required choice is missing; the optional text is not');
  values.window = { selected: [OTHER] };
  assert.equal(problems(card.form, values).window, 'Write your answer for Other…');
  values.window = { selected: [OTHER], other: '  Thu  ' };
  values.notes = '  ok ';
  assert.deepEqual(problems(card.form, values), {});
  assert.deepEqual(payload(card.form, values), { window: { selected: [OTHER], other: 'Thu' }, notes: 'ok' });
  values.window = { selected: ['tue'], other: 'left over' };
  assert.deepEqual(payload(card.form, values).window, { selected: ['tue'] }, 'Other… text is sent only when Other… is picked');
});

test('the answer summary uses option labels and the Other… text', async () => {
  const { answerSummary } = await import('../src/cards');
  const card = questionCard({ id: 'M1', raw: { actionMetadata: { action, state: 'prepared' } } })!;
  assert.deepEqual(answerSummary(card.form, { window: { selected: ['tue'] }, notes: '' }), [['Which window?', 'Tue']]);
  assert.deepEqual(answerSummary(card.form, { window: { selected: [OTHER], other: 'Thu' }, notes: 'ok' }), [['Which window?', 'Thu'], ['Anything else?', 'ok']]);
});

test('card text in Raft localized form picks the reader language and fills placeholders', async () => {
  const { localized } = await import('../src/cards');
  const t = { key: 'actionCard.q', text: { en: 'Answer {who}', 'zh-cn': '回答 {who} 的问题 {{x}}' }, params: { who: { kind: 'agent', id: 'a', fallback: 'Sam' } } };
  assert.equal(localized(t, 'zh-CN'), '回答 Sam 的问题 {x}');
  assert.equal(localized(t, 'fr'), 'Answer Sam');
  assert.equal(localized('plain'), 'plain');
  const card = questionCard({ id: 'M9', raw: { actionMetadata: { action, state: 'prepared', confirmationVersion: 2, presentation: { card: {
    title: { key: 'k.t', text: { en: 'Question from Sam' } },
    forms: { answer: { title: { key: 'k.f', text: { en: 'Answer' } }, submitLabel: { key: 'k.s', text: { en: 'Send' } }, fields: [
      { type: 'Choice', name: 'looks', label: { key: 'k.l', text: { en: 'Looks right?' } }, multiple: false,
        options: [{ value: 'ok', label: { key: 'k.o1', text: { en: 'Yes' } } }, { value: 'issue', label: { key: 'k.o2', text: { en: 'No' } } }],
        other: { label: { key: 'k.other', text: { en: 'Other…' } }, maxLength: 200 } },
    ] } } } } } } });
  assert.ok(card);
  assert.equal(card.title, 'Question from Sam');
  assert.equal(card.form.id, 'answer', 'the form key goes back with the answer');
  assert.equal(card.form.submitLabel, 'Send');
  const field = card.form.fields[0];
  assert.ok(field.type === 'Choice');
  assert.equal(field.label, 'Looks right?');
  assert.deepEqual(field.options.map(option => option.label), ['Yes', 'No']);
});

test('an agent named in card text by ID shows its name', async () => {
  const card = questionCard({ id: 'M10', raw: { actionMetadata: { action, state: 'prepared', presentation: { card: { title: 'Q', forms: { reply: {
    title: 'Answer', submitLabel: 'Send', description: { key: 'k.d', text: { en: '{agent} will see your answers.' }, params: { agent: { kind: 'agent', id: 'B67B93D3-0000', fallback: 'b67b93d3' } } },
    fields: [{ type: 'TextArea', name: 'notes', label: 'Notes', maxLength: 100 }] } } } } } } }, id => id.toLowerCase() === 'b67b93d3-0000' ? 'Sam' : undefined);
  assert.equal(card?.form.id, 'reply');
  assert.equal(card?.form.description, 'Sam will see your answers.');
});
