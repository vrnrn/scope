// Viewer for exported standalone HTML (bundled as an IIFE into dist/standalone.js).
import { ScopeDocumentView } from '@scope/view';

const source = JSON.parse(document.getElementById('scope-source')?.textContent ?? '""') as string;
new ScopeDocumentView(document.getElementById('scope-root') as HTMLElement, source);
