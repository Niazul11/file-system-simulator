import { useMemo } from 'react';
import { dateLabel, imageType, isText, kindOf, sizeLabel, type Item } from '../files';
import { modeText, userName } from '../shell/format';
import { baseName } from '../shell/paths';
import type { Shell } from '../shell/shell';
import { Preview } from './Files';

const MAX_TEXT = 1500; // enough for the panel, the rest is one double-click away

// The panel beside the files: what is selected, and the beginning of a text file.
export function Details({ shell, chosen }: { shell: Shell; chosen: Item[] }) {
  const item = chosen.length === 1 ? chosen[0] : undefined;
  const { path, info } = item ?? {};
  const text = useMemo(() => {
    if (!path || info?.type !== 'file' || imageType(path)) return '';
    try {
      const bytes = shell.fs.readFile(path);
      return isText(bytes) ? new TextDecoder().decode(bytes).slice(0, MAX_TEXT) : '';
    } catch {
      return ''; // not allowed to read it
    }
  }, [shell, path, info?.type, info?.size, info?.modified]);

  if (!item || !info) {
    const size = chosen.reduce((sum, one) => sum + (one.info.type === 'file' ? one.info.size : 0), 0);
    return (
      <aside className="details" aria-label="Details">
        <p>{chosen.length === 0 ? 'Select a file to see what is in it.' : `${chosen.length} items selected${size > 0 ? `, ${sizeLabel(size)}` : ''}.`}</p>
      </aside>
    );
  }
  let inside = '';
  if (info.type === 'directory') {
    try {
      const count = shell.fs.list(item.path).length;
      inside = `, ${count} ${count === 1 ? 'item' : 'items'}`;
    } catch {
      inside = ', closed to this user';
    }
  }
  return (
    <aside className="details" aria-label="Details">
      <div className="shown" key={item.path}>
        <Preview shell={shell} item={item} />
        <h2>{baseName(item.path)}</h2>
        {text && (
          <pre tabIndex={0} aria-label={`Beginning of ${baseName(item.path)}`} role="group">
            {text}
          </pre>
        )}
        <dl>
          <dt>Kind</dt>
          <dd>{kindOf(item).name + inside}</dd>
          {info.type === 'file' && (
            <>
              <dt>Size</dt>
              <dd>{sizeLabel(info.size)}</dd>
            </>
          )}
          <dt>Changed</dt>
          <dd>{dateLabel(info.modified)}</dd>
          <dt>Owner</dt>
          <dd>{userName(info.owner)}</dd>
          <dt>Permissions</dt>
          <dd>
            <code>{modeText(info)}</code>
          </dd>
        </dl>
      </div>
    </aside>
  );
}
