// Adresse du flux principal lue par le backend pour une image 1080p.
import test from 'node:test';
import assert from 'node:assert/strict';

import { proxyRtspUrl } from '../apps/api/videoProxyService.js';

test('sans compte : adresse simple du proxy local', () => {
  assert.equal(
    proxyRtspUrl('prod-cam-4', { user: '', password: '' }),
    'rtsp://127.0.0.1:8554/prod-cam-4',
  );
});

test('avec compte : identifiants encodés', () => {
  const url = proxyRtspUrl('prod-cam-4', { user: 'emag', password: 'p@ss:mot' });
  assert.equal(url, 'rtsp://emag:p%40ss%3Amot@127.0.0.1:8554/prod-cam-4');
  assert.ok(!url.includes('p@ss'));
});

test('port et hôte choisis', () => {
  assert.equal(
    proxyRtspUrl('dev-cam-1', { user: '', password: '', port: 9554, host: '10.0.0.5' }),
    'rtsp://10.0.0.5:9554/dev-cam-1',
  );
});

test('barre oblique de tête retirée', () => {
  assert.equal(
    proxyRtspUrl('/prod-cam-9', { user: '', password: '' }),
    'rtsp://127.0.0.1:8554/prod-cam-9',
  );
});

test('nom vide : adresse racine, sans planter', () => {
  assert.equal(proxyRtspUrl('', { user: '', password: '' }), 'rtsp://127.0.0.1:8554/');
});
