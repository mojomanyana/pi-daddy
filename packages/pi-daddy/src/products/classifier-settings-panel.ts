export const classifierPanel = `<div class="card" id="classifiers">
  <h2>Private Harvest</h2>
  <p>Harvest creates invented exercises from general signs of trouble. Suggest waits for your review. Auto saves a local exercise. Off skips both. No skill is activated.</p>
  <p>Current mode · <strong id="harvest-mode">loading</strong></p>
  <div class="bar">
    <button onclick="setHarvestMode('suggest')">Suggest</button>
    <button onclick="setHarvestMode('auto')">Auto</button>
    <button onclick="setHarvestMode('off')">Off</button>
  </div>
  <div id="harvest-status" class="msg" role="status"></div>
  <h3>Optional classifier test</h3>
  <p>This uses a fictional example. Only Test makes a model call. These settings have no effect on Harvest.</p>
  <button id="load-classifiers" onclick="loadClassifiers()">Choose a test model</button>
  <div id="classifier-fields" hidden>
    <div class="bar"><label>Provider <select id="classifier-provider"></select></label>
      <label>Model <select id="classifier-model"></select></label></div>
    <div class="bar"><label>Test threshold <input type="number" id="classifier-threshold" min="0" max="1" step="any" required /></label></div>
    <div class="bar"><button class="primary" onclick="classifierAction('save')">Save test settings</button>
      <button id="classifier-test" onclick="classifierAction('test')">Test with a synthetic turn</button></div>
  </div><div class="msg" role="status" id="classifier-message"></div></div>`;

export const classifierScript = `
async function setHarvestMode(mode) {
  const status = document.getElementById('harvest-status');
  try {
    const {ok, data} = await post('/api/classifiers', {action:'mode', mode});
    if (!ok) throw Error(data.error || 'Unable to save Harvest mode.');
    document.getElementById('harvest-mode').textContent = data.mode;
    status.textContent = data.changed ? 'Harvest mode saved.' : 'Already selected.';
  } catch (e) { status.textContent = e.message; }
}
let classifierConfig;
const cf = (name) => document.getElementById('classifier-' + name);
function populateModels(preferred) {
  const provider = cf('provider').value;
  const models = [...new Set([...classifierConfig.models, classifierConfig.selected])];
  const matches = provider ? models.filter((m) => m.startsWith(provider + '/')) : [''];
  cf('model').replaceChildren(...matches.map((m) => new Option(m ? m.slice(provider.length + 1) + (!classifierConfig.models.includes(m) ? " (unavailable)" : "") : 'Default threshold', m)));
  if (matches.includes(preferred)) cf('model').value = preferred;
  selectClassifier();
}
function selectClassifier() {
  const m = cf('model').value;
  cf('threshold').value = m ? classifierConfig.thresholds[m] : classifierConfig.defaultThreshold;
  cf('test').disabled = !classifierConfig.models.includes(m);
}
async function loadClassifiers() {
  cf('message').textContent = 'Loading classifiers…';
  try {
    const {ok,data} = await post('/api/classifiers', {action:'list'});
    if (!ok) throw Error(data.error || 'Catalog unavailable');
    classifierConfig = data;
    const providers = [...new Set([...data.models, data.selected].filter(Boolean).map((id) => id.split('/')[0]))].sort();
    cf('provider').replaceChildren(new Option('No test model', ''), ...providers.map((p) => new Option(p,p)));
    cf('provider').value = data.selected.split('/')[0];
    cf('provider').onchange = () => populateModels();
    cf('model').onchange = selectClassifier;
    populateModels(data.selected);
    document.getElementById('classifier-fields').hidden = false;
    document.getElementById('load-classifiers').textContent = 'Refresh catalog';
    cf('message').textContent = [...data.errors, ...(data.recovery ? ['Saved classifier unavailable. ' + data.recovery] : [])].join('. ');
  } catch (e) { cf('message').textContent = e.message; }
}
async function classifierAction(action) {
  if (!cf('threshold').reportValidity()) return;
  const values = {action, model:cf('model').value, threshold:cf('threshold').valueAsNumber};
  cf('message').textContent = action === 'test' ? 'Testing…' : 'Saving…';
  try {
    const {ok,data} = await post('/api/classifiers', values);
    if (!ok) throw Error(data.error || 'Classifier request failed');
    if (action === 'test') {
      cf('message').textContent = data.model + ' · probability ' + data.probability + ' · ' + (data.save ? 'save' : 'skip') + ' · ' + data.latencyMs + ' ms';
    } else {
      classifierConfig.selected = values.model;
      if (values.model) classifierConfig.thresholds[values.model] = values.threshold;
      else classifierConfig.defaultThreshold = values.threshold;
      cf('message').textContent = 'Settings saved.';
    }
  } catch (e) { cf('message').textContent = e.message; }
}
`;
