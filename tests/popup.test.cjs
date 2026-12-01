const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');

const source = readFileSync(path.join(__dirname, '../Nomi Extension/Resources/popup.js'), 'utf8');

async function submit(reply) {
    const elements = Object.fromEntries(['textInput', 'createButton', 'status'].map(id => [id, {
        style: {}, classList: {remove() {}}, focus() {}, scrollHeight: 20,
        addEventListener(event, handler) { this[event] = handler; }
    }]));
    elements.textInput.value = 'Design review on December 12 at 2 pm';
    const messages = [];
    vm.runInNewContext(source, {
        document: {getElementById: id => elements[id]},
        browser: {runtime: {sendMessage(message) {
            messages.push(message);
            return Promise.resolve(message.name === 'parseEvent' ? reply : {success: true});
        }}},
        setTimeout() {}, TextEncoder, crypto: webcrypto, console
    });
    await elements.createButton.click();
    return {messages, status: elements.status.innerHTML, disabled: elements.createButton.disabled};
}

test('native parsing produces an ICS import without requesting credentials', async () => {
    const content = JSON.stringify({title: 'Design review', date: '2026-12-12', start_time: '14:00', end_time: '14:30'});
    const {messages, status} = await submit({success: true, content});
    assert.deepEqual(messages.map(m => m.name), ['parseEvent', 'saveICS']);
    assert.match(messages[1].ics, /SUMMARY:Design review/);
    assert.match(status, /Invite created/);
});

test('a native authentication error restores the form without saving an event', async () => {
    const {messages, status, disabled} = await submit({success: false, error: 'Invalid API key (401)'});
    assert.deepEqual(messages.map(m => m.name), ['parseEvent']);
    assert.match(status, /key seems invalid/);
    assert.equal(disabled, false);
});

test('a no-event reply never creates an ICS file', async () => {
    const {messages, status} = await submit({success: true, content: 'none'});
    assert.deepEqual(messages.map(m => m.name), ['parseEvent']);
    assert.match(status, /Could not detect event details/);
});

test('late events keep a next-day end and use a UTC creation timestamp', async () => {
    const content = JSON.stringify({title: 'Late review', date: '2026-12-31', start_time: '23:30'});
    const {messages} = await submit({success: true, content});
    assert.match(messages[1].ics, /DTSTART:20261231T233000\r\n/);
    assert.match(messages[1].ics, /DTEND:20270101T003000\r\n/);
    assert.match(messages[1].ics, /DTSTAMP:\d{8}T\d{6}Z\r\n/);
});

test('invalid dates stay in the form rather than silently rolling forward', async () => {
    const content = JSON.stringify({title: 'Review', date: '2026-02-30', start_time: '12:00', end_time: '13:00'});
    const {messages, status, disabled} = await submit({success: true, content});
    assert.deepEqual(messages.map(m => m.name), ['parseEvent']);
    assert.match(status, /date or time is invalid/);
    assert.equal(disabled, false);
});

test('multiline bilingual descriptions are kept in a single calendar property', async () => {
    const content = JSON.stringify({title: 'Review', date: '2026-12-12', start_time: '12:00',
        end_time: '13:00', description: 'English\rالعربية\r\nNotes, room 2'});
    const {messages} = await submit({success: true, content});
    assert.ok(messages[1].ics.includes('DESCRIPTION:English\\nالعربية\\nNotes\\, room 2\r\n'));
    assert.ok(messages[1].ics.endsWith('END:VCALENDAR\r\n'));
});

test('an explicit overnight end preserves the requested time', async () => {
    const content = JSON.stringify({title: 'Observation', date: '2026-12-12',
        start_time: '23:00', end_time: '02:30'});
    const {messages} = await submit({success: true, content});
    assert.match(messages[1].ics, /DTEND:20261213T023000\r\n/);
});

test('long calendar fields fold at 75 UTF-8 bytes without splitting Unicode characters', async () => {
    const description = 'English العربية 🌐 '.repeat(18);
    const content = JSON.stringify({title: 'Review', date: '2026-12-12', start_time: '12:00',
        end_time: '13:00', description});
    const {messages} = await submit({success: true, content});
    const {ics} = messages[1];
    assert.match(ics, /\r\n /);
    assert.ok(ics.split('\r\n').every(line => Buffer.byteLength(line, 'utf8') <= 75));
    assert.ok(ics.replace(/\r\n /g, '').includes('DESCRIPTION:' + description + '\r\n'));
});

test('repeated exports receive different event identifiers', async () => {
    const content = JSON.stringify({title: 'Review', date: '2026-12-12', start_time: '12:00', end_time: '13:00'});
    const first = await submit({success: true, content});
    const second = await submit({success: true, content});
    const uid = result => result.messages[1].ics.match(/^UID:(.+)\r$/m)[1];
    assert.match(uid(first), /^[\da-f-]{36}@nomi\.app$/i);
    assert.notEqual(uid(first), uid(second));
});
