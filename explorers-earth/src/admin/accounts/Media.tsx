import { useEffect, useState } from 'react';
import { Image } from 'lucide-react';
import { post } from '../api';

function InspectedImage({ inspectionId, mediaId }: { inspectionId: string; mediaId: string }) {
  const [url, set] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    let object: string | undefined;
    post<Blob>('/inspections/media', { inspectionId, mediaId }, controller.signal)
      .then(blob => {
        if (!controller.signal.aborted) {
          object = URL.createObjectURL(blob);
          set(object);
        }
      })
      .catch(() => { if (!controller.signal.aborted) set(''); });
    return () => {
      controller.abort();
      if (object) URL.revokeObjectURL(object);
    };
  }, [inspectionId, mediaId]);
  if (!url) return <p role="status">{url === '' ? 'Media unavailable' : 'Loading image…'}</p>;
  return <img className="inspected-image" alt="Saved media" src={url} onError={() => set('')} />;
}

export function Media({ inspectionId, mediaId }: { inspectionId: string; mediaId: string }) {
  const [open, toggle] = useState(false);
  return <div className="stack tight">
    <button onClick={() => toggle(!open)}><Image size={16} />{open ? 'Close image' : 'View image'}</button>
    {open && <InspectedImage inspectionId={inspectionId} mediaId={mediaId} />}
  </div>;
}
