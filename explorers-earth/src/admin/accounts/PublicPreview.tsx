import { useRef, useState } from 'react';
import { Copy, Download, QrCode } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { buildQrUrl } from '../../utils/listShareUrls';
import { QR_CONFIG } from '../../utils/qrCodeService';
import type { PublicResult, PublicTarget } from '../../../../tunes/shared/admin/records';
import { Refresh, Waiting } from '../Common';
import { useRead } from '../ui';
import { VisibilityPanel } from '../VisibilityPanel';

function Destination({ url, tagged }: { url: string; tagged: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [message, set] = useState('');
  const [show, display] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(url); set('Link copied'); }
    catch { set('Copy failed. Select the address above to copy it manually.'); }
  }
  function download() {
    if (!canvas.current) return;
    try {
      const link = document.createElement('a');
      link.href = canvas.current.toDataURL('image/png');
      link.download = 'explorers-qr.png';
      link.click();
    } catch { set('Download unavailable. Try again.'); }
  }
  return <div className="stack">
    <p className="address">{url}</p>
    <div className="row">
      <button className="primary" onClick={copy}><Copy size={16} />Copy link</button>
      {tagged && tagged === buildQrUrl(url) && <button aria-expanded={show} onClick={() => display(!show)}><QrCode size={17} />
        {show ? 'Hide QR code' : 'Show QR code'}</button>}
    </div>
    {show && tagged && <div className="stack qr">
      <QRCodeCanvas ref={canvas} size={QR_CONFIG.size.xl * 2} level={QR_CONFIG.level}
        marginSize={4} value={tagged} title="Public destination QR code" />
      <button onClick={download}><Download size={17} />Download QR code</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </div>;
}

export function PublicPreview({ target }: { target: PublicTarget }) {
  const result = useRead<PublicResult>('/public-view', target);
  const data = result.data;
  if (!data) return <Waiting resource={result} />;
  return <div className="columns">
    <div className="stack">
      <section className="panel stack">
        <div className="between"><h2>Guest preview</h2><span className={'badge ' + (data.guestVisible ? 'good' : 'warn')}>
          {data.guestVisible ? 'Public' : 'Unavailable'}</span></div>
        {data.guestVisible && data.preview && <div className="stack tight">
          <h3>{data.preview.title}</h3><p className="prose">{data.preview.description}</p>
        </div>}
        {data.guestVisible && data.url ? <Destination key={data.url} url={data.url} tagged={data.qrUrl} />
          : <p className="muted">No shareable public destination for this selection.</p>}
      </section>
      <Refresh at={data.observedAt} retry={result.retry} />
    </div>
    <VisibilityPanel result={data} />
  </div>;
}
