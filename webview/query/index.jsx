import { createSignal } from 'solid-js';
import { render } from '@solidjs/web';
import { createDesignerController } from '../../resources/query/controller.mjs';
import { startCompanion } from './companion.mjs';
import { ConstructorApp } from './App.jsx';

const root = document.getElementById('root');
if (root.dataset.queryPreviewCompanion === "true") startCompanion(acquireVsCodeApi(),root);
else {
const [view, update] = createSignal();
const controller = createDesignerController(acquireVsCodeApi(), root, update);
render(() => <ConstructorApp controller={controller} view={view} />, root);
controller.start();
}
