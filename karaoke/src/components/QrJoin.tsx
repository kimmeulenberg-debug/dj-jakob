import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../api';

/** Bepaalt het adres dat telefoons op hetzelfde netwerk kunnen openen. */
async function joinUrl(): Promise<string> {
  const { hostname, port, protocol, origin } = location;
  if (hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '[::1]') return origin + '/';
  const { lanIps } = await api.info();
  return lanIps[0] ? `${protocol}//${lanIps[0]}${port ? ':' + port : ''}/` : origin + '/';
}

export function QrJoin({ large = false }: { large?: boolean }) {
  const [url, setUrl] = useState('');
  const [svg, setSvg] = useState('');

  useEffect(() => {
    joinUrl().then(setUrl).catch(() => setUrl(location.origin + '/'));
  }, []);

  useEffect(() => {
    if (!url) return;
    QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#0a0a1a', light: '#ffffff' } }).then(setSvg);
  }, [url]);

  if (!svg) return null;
  return (
    <div className={`qr ${large ? 'qr-large' : ''}`}>
      <div className="qr-code" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="qr-text">
        <b>Scan &amp; zing mee!</b>
        <span>{url.replace(/^https?:\/\//, '')}</span>
      </div>
    </div>
  );
}
