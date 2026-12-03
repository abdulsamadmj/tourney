import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ImagePlus } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button, buttonClass } from '@/components/ui/Button';
import { dataService } from '@/lib/supabase/dataService';
import { ACCEPTED_TYPES } from '@/lib/media/compress';
import { describeImage, describeProgress, type UploadProgress } from '@/lib/media/upload';
import { matchPhotos, type PhotoMatch } from '@/lib/import/photoMatch';
import type { Player } from '@/types/database.types';

type RowState = 'pending' | 'uploading' | 'done' | 'failed' | 'skipped';

interface Row {
  file: File;
  match: PhotoMatch;
  state: RowState;
  error?: string;
  progress?: UploadProgress;
  /** "1600×1067 · 380 KB" once uploaded. */
  result?: string;
}

const ACCEPT = ACCEPTED_TYPES.photo;
const CONCURRENCY = 3;

interface Props {
  isOpen: boolean;
  onClose: () => void;
  players: Player[];
  tournamentId: string;
  onUploaded: () => void;
}

/**
 * Bulk player photos: pick many images, match each to a player by file name (slug, full
 * name or player number), resize for the big screen in the browser (1600 px WebP, at most
 * 450 KB, src/lib/media/compress.ts), upload and set the player's photo_url. Three at a time.
 */
export const PhotoBulkUploadDialog: React.FC<Props> = ({ isOpen, onClose, players, tournamentId, onUploaded }) => {
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [inputKey, setInputKey] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setRows([]);
      setInputKey(k => k + 1);
    }
  }, [isOpen]);

  const byId = useMemo(() => new Map(players.map(p => [p.id, p])), [players]);

  const pick = (list: FileList | null) => {
    const files = [...(list ?? [])];
    const matches = matchPhotos(files.map(f => f.name), players);
    setRows(
      files.map((file, i) => {
        const match = matches[i];
        if (!ACCEPT.includes(file.type)) return { file, match: { status: 'unmatched', reason: 'Not a photo (JPG, PNG, WebP or HEIC)' }, state: 'skipped' };
        return { file, match, state: match.status === 'matched' ? 'pending' : 'skipped' };
      }),
    );
  };

  const update = (i: number, patch: Partial<Row>) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const upload = async () => {
    setRunning(true);
    const queue = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.state === 'pending' || r.state === 'failed');
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { r, i } = next;
        if (r.match.status !== 'matched') continue;
        update(i, { state: 'uploading', error: undefined, progress: { stage: 'preparing' } });
        try {
          let result: string | undefined;
          const url = await dataService.uploadPlayerPhoto(r.file, tournamentId, progress => {
            if (progress.stage === 'done') result = describeImage(progress.image);
            update(i, { progress });
          });
          await dataService.updatePlayer(r.match.playerId, { photo_url: url });
          update(i, { state: 'done', progress: undefined, result });
        } catch (e) {
          update(i, { state: 'failed', progress: undefined, error: (e as Error).message });
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    setRunning(false);
    onUploaded();
  };

  const matched = rows.filter(r => r.match.status === 'matched').length;
  const todo = rows.filter(r => r.state === 'pending' || r.state === 'failed').length;
  const done = rows.filter(r => r.state === 'done').length;

  return (
    <Modal isOpen={isOpen} onClose={running ? () => {} : onClose} title="Upload player photos" description="Name each file after the player (asha-kumar.jpg or Asha Kumar.png) or their shirt number (7.jpg)." maxWidth="xl">
      <div className="space-y-3 text-sm">
        <label className={`${buttonClass('secondary', 'sm')} cursor-pointer`}>
          <ImagePlus className="w-4 h-4" />
          {rows.length ? 'Choose other images' : 'Choose images'}
          <input key={inputKey} type="file" multiple accept={ACCEPT.join(',')} className="sr-only" onChange={e => pick(e.target.files)} disabled={running} data-testid="photo-files" />
        </label>

        {rows.length > 0 && (
          <>
            <p className="text-xs" data-testid="photo-summary">
              {rows.length} file{rows.length === 1 ? '' : 's'} · <span className="text-good font-semibold">{matched} matched</span>
              {rows.length - matched > 0 && <span className="text-warn"> · {rows.length - matched} not matched (skipped)</span>}
              {done > 0 && <span> · {done} uploaded</span>}
            </p>
            <div className="max-h-80 overflow-auto border border-line rounded-card-sm">
              <table className="tf-table w-full text-xs">
                <thead className="sticky top-0 bg-surface">
                  <tr className="text-left text-[10px] uppercase tracking-wider text-muted">
                    <th className="px-2 py-1.5">File</th>
                    <th className="px-2 py-1.5">Player</th>
                    <th className="px-2 py-1.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const player = r.match.status !== 'unmatched' ? byId.get(r.match.playerId) : undefined;
                    return (
                      <tr key={`${r.file.name}-${i}`} className="border-t border-line" data-photo-state={r.state}>
                        <td className="px-2 py-1 font-mono text-muted truncate max-w-[14rem]">{r.file.name}</td>
                        <td className="px-2 py-1 text-ink">
                          {player ? `${player.full_name}${player.player_number !== null ? ` #${player.player_number}` : ''}` : '—'}
                          {r.match.status === 'matched' && r.match.by === 'number' && <span className="text-muted"> (by number)</span>}
                        </td>
                        <td className="px-2 py-1">
                          {r.state === 'done' && (
                            <span className="text-good inline-flex items-center gap-1" title={r.result}>
                              <CheckCircle2 className="w-3.5 h-3.5" /> Uploaded
                              {r.result && <span className="text-muted font-mono tabular-nums">· {r.result}</span>}
                            </span>
                          )}
                          {r.state === 'uploading' && <span className="text-muted tabular-nums" aria-live="polite">{describeProgress(r.progress) || 'Uploading…'}</span>}
                          {r.state === 'pending' && <span className="text-ink">Ready</span>}
                          {r.state === 'failed' && <span className="text-bad">{r.error}</span>}
                          {r.state === 'skipped' && <span className="text-warn">{r.match.status === 'matched' ? 'Skipped' : r.match.reason}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose} disabled={running}>{done ? 'Done' : 'Cancel'}</Button>
              <Button variant="primary" onClick={upload} disabled={!todo || running} isLoading={running} data-testid="photo-upload">
                Upload {todo} photo{todo === 1 ? '' : 's'}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};

export default PhotoBulkUploadDialog;
