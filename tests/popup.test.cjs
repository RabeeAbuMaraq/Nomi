const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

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
        setTimeout() {}, console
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
