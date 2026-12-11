// Test — hook de négociation WHEP partagé (direct et relecture).
//
// Vérifie qu'une seule négociation tourne à la fois, que la réponse est
// appliquée, et que le peer comme la session serveur sont fermés en cas
// d'erreur ou au démontage.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/api', () => ({
  default: { closeVideoSession: vi.fn(() => Promise.resolve({ ok: true })) },
}));

import api from '../utils/api';
import { useWhepSession } from '../hooks/useWhepSession';

class FakePeerConnection {
  static instances = [];

  constructor(config) {
    this.config = config;
    this.closed = false;
    this.iceGatheringState = 'complete';
    this.localDescription = { type: 'offer', sdp: 'offre-sdp' };
    this.remoteDescription = null;
    this.ontrack = null;
    this.oniceconnectionstatechange = null;
    FakePeerConnection.instances.push(this);
  }

  addTransceiver() {}

  addEventListener() {}

  removeEventListener() {}

  async createOffer() {
    return { type: 'offer', sdp: 'offre-sdp' };
  }

  async setLocalDescription(desc) {
    this.localDescription = desc;
  }

  async setRemoteDescription(desc) {
    this.remoteDescription = desc;
  }

  close() {
    this.closed = true;
  }
}

beforeEach(() => {
  FakePeerConnection.instances = [];
  vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function setup() {
  const hook = renderHook(() => useWhepSession());
  const video = document.createElement('video');
  // jsdom refuse srcObject par défaut : on le rend simple à écrire.
  Object.defineProperty(video, 'srcObject', { writable: true, value: null });
  hook.result.current.videoRef.current = video;
  return { hook, video, pc: () => FakePeerConnection.instances.at(-1) };
}

describe('useWhepSession', () => {
  it('négocie une fois et applique la réponse', async () => {
    const { hook, video, pc } = setup();
    const negotiate = vi
      .fn()
      .mockResolvedValue({ answerSdp: 'reponse-sdp', sessionToken: 'jeton-1' });
    const onStreaming = vi.fn();

    let result;
    await act(async () => {
      result = await hook.result.current.start({ negotiate, onStreaming });
    });

    expect(negotiate).toHaveBeenCalledTimes(1);
    expect(negotiate).toHaveBeenCalledWith('offre-sdp');
    expect(result.answerSdp).toBe('reponse-sdp');
    expect(pc().remoteDescription).toEqual({ type: 'answer', sdp: 'reponse-sdp' });

    const stream = { id: 'flux' };
    await act(async () => {
      pc().ontrack({ streams: [stream] });
    });
    expect(video.srcObject).toBe(stream);
    expect(onStreaming).toHaveBeenCalledTimes(1);
  });

  it('ferme le peer et la session serveur au stop', async () => {
    const { hook, video, pc } = setup();
    const negotiate = vi.fn().mockResolvedValue({ answerSdp: 'a', sessionToken: 'jeton-2' });

    await act(async () => {
      await hook.result.current.start({ negotiate });
    });
    await act(async () => {
      hook.result.current.stop();
    });

    expect(pc().closed).toBe(true);
    expect(video.srcObject).toBeNull();
    expect(api.closeVideoSession).toHaveBeenCalledWith('jeton-2');
  });

  it('ferme le peer quand la négociation échoue', async () => {
    const { hook, video, pc } = setup();

    await act(async () => {
      await expect(
        hook.result.current.start({ negotiate: () => Promise.reject(new Error('boum')) }),
      ).rejects.toThrow('boum');
    });

    expect(pc().closed).toBe(true);
    expect(video.srcObject).toBeNull();
  });

  it('une nouvelle ouverture ferme la précédente', async () => {
    const { hook, pc } = setup();
    const negotiate = vi.fn().mockResolvedValue({ answerSdp: 'a', sessionToken: 'jeton-3' });

    await act(async () => {
      await hook.result.current.start({ negotiate });
    });
    const first = pc();

    await act(async () => {
      await hook.result.current.start({ negotiate });
    });

    expect(first.closed).toBe(true);
    expect(api.closeVideoSession).toHaveBeenCalledWith('jeton-3');
    expect(FakePeerConnection.instances).toHaveLength(2);
  });
});
