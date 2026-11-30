import { describe, expect, it } from 'vitest';
import { namesFromFilename, normalize, songKey } from './meta';
import { pickMatch, type Hit } from './lyrics';

describe('namesFromFilename', () => {
  it('splitst artiest en titel', () => {
    expect(namesFromFilename('/m/Doe Maar - Smoorverliefd.mp3')).toEqual({ artist: 'Doe Maar', title: 'Smoorverliefd' });
  });
  it('verwijdert tracknummers en underscores', () => {
    expect(namesFromFilename('07 - Bløf_-_Zoutelande.mp3')).toEqual({ artist: 'Bløf', title: 'Zoutelande' });
    expect(namesFromFilename('07. Bløf - Zoutelande.mp3')).toEqual({ artist: 'Bløf', title: 'Zoutelande' });
  });
  it('geeft alleen een titel als er geen streepje is', () => {
    expect(namesFromFilename('Zoutelande.mp3')).toEqual({ artist: '', title: 'Zoutelande' });
  });
});

describe('normalize', () => {
  it('negeert hoofdletters, accenten, haakjes en leestekens', () => {
    expect(normalize('Ça Plane Pour Moi (Live)')).toBe('caplanepourmoi');
    expect(songKey('Blof', 'Zoutelande [Remastered]')).toBe(songKey('BLØF'.replace('Ø', 'o'), 'zoutelande'));
  });
});

describe('pickMatch', () => {
  const hit = (over: Partial<Hit>): Hit => ({ id: 1, trackName: 'Zoutelande', duration: 200, syncedLyrics: '[00:01.00]x', ...over });
  it('accepteert gelijke titel met passende duur', () => {
    expect(pickMatch([hit({ duration: 202 })], 'Zoutelande', 200).status).toBe('ok');
  });
  it('kiest de duur die het dichtst bij komt', () => {
    const r = pickMatch([hit({ id: 1, duration: 203, syncedLyrics: 'A' }), hit({ id: 2, duration: 200, syncedLyrics: 'B' })], 'Zoutelande', 200);
    expect(r.lrc).toBe('B');
  });
  it('gokt niet bij afwijkende duur of titel', () => {
    expect(pickMatch([hit({ duration: 260 })], 'Zoutelande', 200).status).toBe('review');
    expect(pickMatch([hit({ trackName: 'Iets anders' })], 'Zoutelande', 200).status).toBe('review');
  });
  it('geeft none zonder gesynchroniseerde tekst, en review zonder bekende duur', () => {
    expect(pickMatch([hit({ syncedLyrics: null })], 'Zoutelande', 200).status).toBe('none');
    expect(pickMatch([hit({})], 'Zoutelande', 0).status).toBe('review');
  });
});

describe('readMeta', () => {
  it('gebruikt de oorspronkelijke bestandsnaam als er geen tags zijn', async () => {
    const { readMeta } = await import('./meta');
    const m = await readMeta('/tmp/xyz123.mp3', 'Bløf - Zoutelande.mp3');
    expect(m).toMatchObject({ artist: 'Bløf', title: 'Zoutelande' });
  });
});
