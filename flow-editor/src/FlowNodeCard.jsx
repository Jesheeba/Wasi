import { useEffect, useRef, useState } from 'react';
import { Handle, Position } from '@xyflow/react';
import { CONDITION_COLORS, FLOW_EDGE_TYPE_LABELS, nodeLabelOf, CONDITION_SUBJECTS, CONDITION_OPS, OPT_IN_STATUSES, WEEKDAYS } from './constants.js';
import { api } from './api.js';

const MEDIA_HEADER_TYPES = ['IMAGE', 'VIDEO', 'GIF', 'DOCUMENT'];

// Lets this node point at a specific uploaded media asset (see
// routes/templates.js's POST /:id/header-media) instead of always sending
// the template's approval-time default sample - uploaded immediately on
// choice so a bad file surfaces here, not at the next flow run.
function TemplateMediaField({ cfg, onConfigChange, template }) {
  const [status, setStatus] = useState('');
  if (!template || !MEDIA_HEADER_TYPES.includes(template.header_type)) return null;

  const onFileChange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setStatus('Uploading…');
    try {
      const asset = await api.uploadHeaderMedia(template.id, file);
      onConfigChange((now) => ({ ...now, headerMediaAssetId: asset.id, headerMediaFilename: asset.filename || file.name }));
      setStatus(`Ready - will send with "${file.name}".`);
    } catch (err) {
      setStatus(`Upload failed: ${err.message}`);
    }
  };

  return (
    <div className="wf-field nodrag">
      <div className="wf-field-label">Header file</div>
      <input className="wf-input" type="file" onChange={onFileChange} />
      <div className="wf-field-static">
        {status || (cfg.headerMediaAssetId
          ? `Using "${cfg.headerMediaFilename || 'the uploaded file'}".`
          : "Uses the template's approval sample unless you choose a file.")}
      </div>
    </div>
  );
}

// Send Media: a file from this computer, or a public link (flow-media-upload.md).
function MediaFileField({ cfg, onConfigChange }) {
  const [status, setStatus] = useState('');
  const { file_id, file_name, media_url, filename, ...rest } = cfg;

  const onFile = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setStatus('Uploading…');
    try {
      const saved = await api.uploadFlowFile(file);
      onConfigChange(({ media_url, filename, ...now }) => ({ ...now, media_type: saved.mediaType, file_id: saved.id, file_name: saved.name, ...(saved.mediaType === 'document' ? { filename: saved.name } : {}) }));
      setStatus('');
    } catch (err) {
      setStatus(`Upload failed: ${err.message}`);
    }
  };

  return (
    <>
      <div className="wf-field-label">File</div>
      {file_id && (
        <div className="wf-file">
          <span className="wf-file-name">{file_name || 'Uploaded file'}</span>
          <button type="button" className="wf-btn-sm" onClick={() => onConfigChange({ ...rest, media_url: '' })}>Remove</button>
        </div>
      )}
      <label className={`wf-btn-sm wf-upload ${status === 'Uploading…' ? 'is-busy' : ''}`}>
        {status === 'Uploading…' ? status : file_id ? 'Replace file' : 'Upload file'}
        <input type="file" aria-label="Upload file" accept=".pdf,.jpg,.jpeg,.png,.mp4" disabled={status === 'Uploading…'} onChange={onFile} />
      </label>
      <div className="wf-field-static" role="status">{status && status !== 'Uploading…' ? status : 'PDF up to 25 MB, JPG or PNG 5 MB, MP4 16 MB.'}</div>
      {!file_id && (
        <>
          <div className="wf-field-label">Or a file link (https)</div>
          <select className="wf-select" aria-label="Media type" value={cfg.media_type || 'image'} onChange={(e) => onConfigChange({ ...cfg, media_type: e.target.value })}>
            <option value="image">Image</option>
            <option value="video">Video</option>
            <option value="document">Document</option>
          </select>
          <TextField className="wf-input" aria-label="File link" type="url" value={media_url} placeholder="https://..." onCommit={(v) => onConfigChange({ ...cfg, media_url: v.trim() })} />
        </>
      )}
    </>
  );
}

// Every text, number and time box. It keeps its own copy while it has the
// focus, so a save, a refresh or a trimmed value never changes the text under
// the cursor; App.jsx (editNode) decides when to save.
function TextField({ as: Tag = 'input', value, onCommit, className = '', ...props }) {
  const saved = value ?? '';
  const [local, setLocal] = useState(saved);
  const el = useRef(null);
  useEffect(() => { if (document.activeElement !== el.current) setLocal(saved); }, [saved]);
  // nowheel: the mouse wheel scrolls a long text instead of zooming the canvas
  return <Tag {...props} className={Tag === 'textarea' ? `${className} nowheel` : className} ref={el} value={local} onBlur={() => setLocal(saved)}
    onChange={(e) => { setLocal(e.target.value); onCommit(e.target.value); }} />;
}
const numberOrNone = (v) => (v ? Number(v) : undefined);

function CharCount({ value, max }) {
  return <span className="wf-charcount">{(value || '').length}/{max}</span>;
}

function BranchRow({ edge, targetLabel, onDelete }) {
  return (
    <div className="wf-branch-row">
      <span className="wf-branch-dot" style={{ background: CONDITION_COLORS[edge.condition_type] }} />
      <span className="wf-branch-label">
        {FLOW_EDGE_TYPE_LABELS[edge.condition_type]}{edge.condition_value ? ` "${edge.condition_value}"` : ''} &rarr; {targetLabel}
      </span>
      <button type="button" className="wf-branch-delete" onClick={onDelete} title="Remove branch">&times;</button>
    </div>
  );
}

// AddBranchControl - the non-drag path for keyword/default/timeout edges
// off a send_interactive_buttons node (button_id edges are drawn by
// dragging from each button's own handle instead; see the node body
// below). A fixed number of draggable handles doesn't make sense for
// these three types since there's no natural 1:1 anchor the way a button
// has - a small inline target picker is simpler and just as correct.
function AddBranchControl({ conditionType, otherNodes, onAdd }) {
  const [targetId, setTargetId] = useState('');
  const [keyword, setKeyword] = useState('');
  if (!otherNodes.length) return null;
  return (
    <div className="wf-add-branch nodrag">
      <select value={targetId} onChange={(e) => setTargetId(e.target.value)} className="wf-select-sm">
        <option value="">{FLOW_EDGE_TYPE_LABELS[conditionType]} goes to…</option>
        {otherNodes.map((n) => <option key={n.id} value={n.id}>{nodeLabelOf(n)} - {n.id.slice(0, 8)}</option>)}
      </select>
      {conditionType === 'keyword' && (
        <input className="wf-input-sm" placeholder="keyword" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
      )}
      <button
        type="button"
        className="wf-btn-sm"
        disabled={!targetId || (conditionType === 'keyword' && !keyword.trim())}
        onClick={() => { onAdd(targetId, conditionType === 'keyword' ? keyword.trim() : undefined); setTargetId(''); setKeyword(''); }}
      >
        +
      </button>
    </div>
  );
}

// Condition step (mc-2): one row per check. Changing the subject resets the
// row to that subject's first comparison so no stale field rides along.
function ConditionRules({ cfg, tags, attributes, onConfigChange }) {
  const rules = cfg.rules || [];
  const setRules = (next) => onConfigChange({ ...cfg, rules: next });
  const update = (i, patch) => setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const fresh = (subject) => ({ tag: { subject, op: 'has', ref: '' }, field: { subject, op: 'is', ref: '', value: '' }, opt_in: { subject, op: 'is', value: 'opted_in' }, time: { subject, op: 'inside', days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '18:00' } }[subject]);
  return (
    <div className="wf-field nodrag">
      <div className="wf-field-label">Go to "Yes" when</div>
      <select className="wf-select" aria-label="Match" value={cfg.match || 'all'} onChange={(e) => onConfigChange({ ...cfg, match: e.target.value })}>
        <option value="all">All checks are true</option>
        <option value="any">Any check is true</option>
      </select>
      {rules.map((r, i) => (
        <div key={i} className="wf-cond-rule">
          <select className="wf-select-sm" aria-label="What to check" value={r.subject} onChange={(e) => setRules(rules.map((x, j) => (j === i ? fresh(e.target.value) : x)))}>
            {CONDITION_SUBJECTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select className="wf-select-sm" aria-label="Comparison" value={r.op} onChange={(e) => update(i, { op: e.target.value })}>
            {(CONDITION_OPS[r.subject] || []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {r.subject === 'tag' && (
            <select className="wf-select-sm" aria-label="Tag" value={r.ref || ''} onChange={(e) => update(i, { ref: e.target.value })}>
              <option value="">Choose a tag…</option>
              {tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          {r.subject === 'field' && (
            <>
              <select className="wf-select-sm" aria-label="Contact field" value={r.ref || ''} onChange={(e) => update(i, { ref: e.target.value })}>
                <option value="">Choose a field…</option>
                {attributes.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.type})</option>)}
              </select>
              {!['is_set', 'is_empty'].includes(r.op) && (
                <TextField className="wf-input-sm" aria-label="Value" maxLength={200} value={r.value} onCommit={(v) => update(i, { value: v })} />
              )}
            </>
          )}
          {r.subject === 'opt_in' && (
            <select className="wf-select-sm" aria-label="Opt-in status" value={r.value || 'opted_in'} onChange={(e) => update(i, { value: e.target.value })}>
              {OPT_IN_STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          )}
          {r.subject === 'time' && (
            <span className="wf-cond-time">
              {WEEKDAYS.map((d, n) => (
                <label key={d}>
                  <input type="checkbox" checked={(r.days || []).includes(n)}
                    onChange={(e) => update(i, { days: e.target.checked ? [...(r.days || []), n].sort() : (r.days || []).filter((x) => x !== n) })} /> {d}
                </label>
              ))}
              <TextField type="time" className="wf-input-sm" aria-label="From" value={r.start} onCommit={(v) => update(i, { start: v })} />
              <TextField type="time" className="wf-input-sm" aria-label="To" value={r.end} onCommit={(v) => update(i, { end: v })} />
            </span>
          )}
          <button type="button" className="wf-branch-delete" aria-label="Remove check" onClick={() => setRules(rules.filter((_, j) => j !== i))}>&times;</button>
        </div>
      ))}
      {rules.length < 10 && (
        <button type="button" className="wf-btn-sm" onClick={() => setRules([...rules, fresh('tag')])}>+ Add check</button>
      )}
    </div>
  );
}

// The card itself - one component handles every node type, branching on
// data.node.type for which fields to show. AiSensy-style: fields are
// edited directly on the card (Header/Body/Footer-shaped inputs with live
// char counts), not in a separate modal - this is Stage 4's whole point.
export default function FlowNodeCard({ id, data, selected }) {
  const { node, isEntry, issues, outgoingEdges, otherNodes, templates, tags, attributes, forms = [], flows = [], channel = 'whatsapp', teamMembers = [], sequences = [], onConfigChange, onDelete, onSetEntry, onAddBranch, onDeleteEdge } = data;
  const cfg = node.config || {};

  const hasIssue = issues && issues.length > 0;
  const alwaysEdge = outgoingEdges.find((e) => e.condition_type === 'always');
  const showAlwaysHandle = ['send_text', 'send_template', 'delay', 'action', 'capture_reply', 'send_form', 'send_media', 'notify_team', 'ask_whatsapp_number'].includes(node.type) && !alwaysEdge;
  const asks = node.type === 'capture_reply' || node.type === 'ask_whatsapp_number';
  const waitsLikeButtons = node.type === 'send_interactive_buttons' || node.type === 'send_list';

  const nodeLabel = (n) => (n ? `${nodeLabelOf(n)} - ${n.id.slice(0, 8)}` : '-');
  const findNode = (nid) => otherNodes.find((n) => n.id === nid) || (n => (n && n.id === node.id ? node : null))(node);

  return (
    <div className={`wf-card ${hasIssue ? 'wf-card-issue' : ''} ${isEntry ? 'wf-card-entry' : ''} ${selected ? 'wf-card-selected' : ''}`}>
      <Handle type="target" position={Position.Left} id="target" style={{ background: 'var(--wf-text-muted)' }} />

      <div className="wf-card-header">
        {isEntry && <span className="wf-entry-badge">ENTRY</span>}
        <span className="wf-card-type">{nodeLabelOf(node)}</span>
        <span className="wf-card-actions nodrag">
          {!isEntry && <button type="button" onClick={onSetEntry} title="Set as entry node">&#9733;</button>}
          <button type="button" onClick={onDelete} title="Delete node">&#128465;</button>
        </span>
      </div>

      {hasIssue && (
        <div className="wf-issue-box">
          {issues.map((iss, i) => <div key={i}>{iss.message}</div>)}
        </div>
      )}

      {(node.type === 'send_text' || waitsLikeButtons || asks || node.type === 'send_form') && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">{asks ? 'Question' : 'Body'} <CharCount value={cfg.body} max={1024} /></div>
          <TextField as="textarea" className="wf-textarea" aria-label={asks ? 'Question' : 'Message text'} rows={3} value={cfg.body} onCommit={(v) => onConfigChange({ ...cfg, body: v })} placeholder={node.type === 'capture_reply' ? "What's your full name?" : 'Hi {{customer_name}}, …'} />
        </div>
      )}

      {node.type === 'ask_whatsapp_number' && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">If the reply isn't {cfg.collect === 'email' ? 'an email address' : 'a number'}, ask again with</div>
          <TextField as="textarea" className="wf-textarea" rows={3} maxLength={900} value={cfg.retry_body || ''} placeholder={cfg.collect === 'email' ? 'Default: please send it like name@example.com' : 'Default: please send it with your country code'}
            onCommit={(v) => onConfigChange({ ...cfg, retry_body: v || undefined })} />
          <div className="wf-field-static">{cfg.collect === 'email' ? 'The address is kept on the Instagram chat. Someone who says no, or sends something else twice, goes on without it.' : 'A new number creates a WhatsApp contact and links this chat to it. A number that already belongs to a contact is offered in the Instagram inbox for someone to link.'}</div>
        </div>
      )}

      {node.type === 'send_interactive_buttons' && (
        <ButtonsField
          buttons={cfg.buttons || []}
          onChange={(buttons) => onConfigChange({ ...cfg, buttons })}
          outgoingEdges={outgoingEdges}
          otherNodes={otherNodes}
          onAddBranch={onAddBranch}
          onDeleteEdge={onDeleteEdge}
        />
      )}

      {node.type === 'send_list' && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">List button text</div>
          <TextField className="wf-input" aria-label="List button text" maxLength={20} value={cfg.button} onCommit={(v) => onConfigChange({ ...cfg, button: v })} />
          <div className="wf-field-label">Section title (optional)</div>
          <TextField className="wf-input" aria-label="Section title" maxLength={24} value={cfg.section_title} onCommit={(v) => onConfigChange({ ...cfg, section_title: v })} />
        </div>
      )}
      {node.type === 'send_list' && (
        <ButtonsField
          buttons={cfg.rows || []}
          onChange={(rows) => onConfigChange({ ...cfg, rows })}
          outgoingEdges={outgoingEdges}
          otherNodes={otherNodes}
          onAddBranch={onAddBranch}
          onDeleteEdge={onDeleteEdge}
          max={10} titleMax={24} label="Options" idPrefix="row"
        />
      )}

      {waitsLikeButtons && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">Timeout (minutes)</div>
          <TextField className="wf-input" type="number" min="1" aria-label="Timeout (minutes)" value={cfg.timeout_minutes || ''} onCommit={(v) => onConfigChange({ ...cfg, timeout_minutes: numberOrNone(v) })} />
        </div>
      )}

      {node.type === 'capture_reply' && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">Save the reply as</div>
          <select className="wf-select" value={cfg.attribute_id || ''} onChange={(e) => onConfigChange({ ...cfg, attribute_id: e.target.value })}>
            <option value="">Choose an attribute…</option>
            {attributes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
      )}

      {asks && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">Timeout (minutes)</div>
          <TextField className="wf-input" type="number" min="1" aria-label="Timeout (minutes)" value={cfg.timeout_minutes || ''} onCommit={(v) => onConfigChange({ ...cfg, timeout_minutes: numberOrNone(v) })} />
        </div>
      )}

      {node.type === 'send_form' && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">Form</div>
          <select className="wf-select" value={cfg.form_id || ''} onChange={(e) => onConfigChange({ ...cfg, form_id: e.target.value })}>
            <option value="">Choose a form…</option>
            {forms.filter((f) => f.meta_flow_id && ['draft', 'published'].includes(f.status)).map((f) => (
              <option key={f.id} value={f.id}>{f.name}{f.status === 'draft' ? ' (draft)' : ''}</option>
            ))}
          </select>
          <div className="wf-field-label">Button text</div>
          <TextField className="wf-input" aria-label="Button text" maxLength={30} value={cfg.cta} placeholder="Open form" onCommit={(v) => onConfigChange({ ...cfg, cta: v })} />
          <div className="wf-field-label">Timeout (minutes)</div>
          <TextField className="wf-input" type="number" min="1" aria-label="Timeout (minutes)" value={cfg.timeout_minutes || ''} onCommit={(v) => onConfigChange({ ...cfg, timeout_minutes: numberOrNone(v) })} />
          <div className="wf-field-static">Waits until the form is submitted. The right-hand handle is the next step after submitting.</div>
        </div>
      )}

      {node.type === 'send_template' && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">Template</div>
          <select className="wf-select" value={cfg.templateName || ''} onChange={(e) => onConfigChange({ ...cfg, templateName: e.target.value })}>
            <option value="">Choose a template…</option>
            {templates.filter((t) => t.status === 'approved').map((t) => (
              <option key={t.id} value={t.name}>{t.name}</option>
            ))}
          </select>
        </div>
      )}

      {node.type === 'send_template' && (
        <TemplateMediaField
          cfg={cfg}
          onConfigChange={onConfigChange}
          template={templates.find((t) => t.name === cfg.templateName)}
        />
      )}

      {node.type === 'delay' && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">Duration (minutes)</div>
          <TextField className="wf-input" type="number" min="0" aria-label="Duration (minutes)" value={cfg.duration_minutes} onCommit={(v) => onConfigChange({ ...cfg, duration_minutes: Number(v) })} />
        </div>
      )}

      {node.type === 'action' && ['add_tag', 'assign_tag', 'remove_tag'].includes(cfg.kind) && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">{cfg.kind === 'remove_tag' ? 'Remove tag' : 'Add tag'}</div>
          <select className="wf-select" value={cfg.tag_id || ''} onChange={(e) => onConfigChange({ ...cfg, tag_id: e.target.value })}>
            <option value="">Choose a tag…</option>
            {tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
      )}
      {node.type === 'action' && (cfg.kind === 'set_field' || cfg.kind === 'clear_field') && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">{cfg.kind === 'clear_field' ? 'Clear contact field' : 'Contact field'}</div>
          <select className="wf-select" aria-label="Contact field" value={cfg.attribute_id || ''} onChange={(e) => onConfigChange({ ...cfg, attribute_id: e.target.value })}>
            <option value="">Choose a field…</option>
            {attributes.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.type})</option>)}
          </select>
          {cfg.kind === 'set_field' && (
            <>
              <div className="wf-field-label">Value</div>
              <TextField className="wf-input" aria-label="Value" maxLength={500} value={cfg.value} placeholder="e.g. Chennai or {{customer_name}}"
                onCommit={(v) => onConfigChange({ ...cfg, value: v })} />
            </>
          )}
        </div>
      )}
      {node.type === 'action' && cfg.kind === 'set_opt_in' && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">New status</div>
          <select className="wf-select" value={cfg.opt_in_event || 'opted_in'} onChange={(e) => onConfigChange({ ...cfg, opt_in_event: e.target.value })}>
            <option value="opted_in">Opted In</option>
            <option value="opted_out">Opted Out</option>
          </select>
        </div>
      )}
      {node.type === 'action' && (cfg.kind === 'subscribe_sequence' || cfg.kind === 'unsubscribe_sequence') && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">{cfg.kind === 'subscribe_sequence' ? 'Add to sequence' : 'Remove from sequence'}</div>
          <select className="wf-select" aria-label="Sequence" value={cfg.sequence_id || ''} onChange={(e) => onConfigChange({ ...cfg, sequence_id: e.target.value })}>
            <option value="">Choose a sequence…</option>
            {sequences.filter((q) => q.status !== 'archived' || q.id === cfg.sequence_id).map((q) => (
              <option key={q.id} value={q.id}>{q.name}{q.status === 'active' ? '' : ` (${q.status})`}</option>
            ))}
          </select>
          {cfg.kind === 'subscribe_sequence' && <div className="wf-field-static">Someone already in the sequence stays where they are.</div>}
        </div>
      )}
      {node.type === 'action' && cfg.kind === 'human_handoff' && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">Reason shown in the inbox (optional)</div>
          <TextField className="wf-input" aria-label="Handover reason" maxLength={200} value={cfg.reason} placeholder="Wants to talk about a refund"
            onCommit={(v) => onConfigChange({ ...cfg, reason: v })} />
          <div className="wf-field-static">Marks the chat "needs a person" in the inbox until someone replies.</div>
        </div>
      )}

      {node.type === 'send_media' && (
        <div className="wf-field nodrag">
          <MediaFileField cfg={cfg} onConfigChange={onConfigChange} />
          <div className="wf-field-label">Caption (optional)</div>
          <TextField as="textarea" className="wf-textarea" rows={3} aria-label="Caption" maxLength={1024} value={cfg.caption} onCommit={(v) => onConfigChange({ ...cfg, caption: v })} />
          {cfg.media_type === 'document' && (
            <>
              <div className="wf-field-label">File name shown (optional)</div>
              <TextField className="wf-input" aria-label="File name" maxLength={240} value={cfg.filename} onCommit={(v) => onConfigChange({ ...cfg, filename: v })} />
            </>
          )}
        </div>
      )}

      {node.type === 'randomizer' && (
        <PathsField paths={cfg.paths || []} onChange={(paths) => onConfigChange({ ...cfg, paths })}
          outgoingEdges={outgoingEdges} otherNodes={otherNodes} onDeleteEdge={onDeleteEdge} />
      )}

      {node.type === 'ai_step' && (
        <AiStepFields cfg={cfg} attributes={attributes} onConfigChange={onConfigChange} outgoingEdges={outgoingEdges}
          otherNodes={otherNodes} onDeleteEdge={onDeleteEdge} targetLabel={(nid) => nodeLabel(findNode(nid))} />
      )}

      {node.type === 'go_to_flow' && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">Continue in flow</div>
          <select className="wf-select" aria-label="Flow to go to" value={cfg.flow_id || ''} onChange={(e) => onConfigChange({ ...cfg, flow_id: e.target.value })}>
            <option value="">Choose a flow…</option>
            {flows.filter((f) => f.id !== node.flow_id && f.status !== 'archived' && (f.channel || 'whatsapp') === channel).map((f) => (
              <option key={f.id} value={f.id}>{f.name}{f.status === 'active' ? '' : ' (draft)'}</option>
            ))}
          </select>
          <div className="wf-field-static">The contact leaves this flow and starts the chosen one.</div>
        </div>
      )}

      {node.type === 'notify_team' && (
        <div className="wf-field nodrag">
          <div className="wf-field-label">Message for your team</div>
          <TextField as="textarea" className="wf-textarea" rows={3} aria-label="Message for your team" maxLength={1000} value={cfg.message} placeholder="{{customer_name}} wants a call back"
            onCommit={(v) => onConfigChange({ ...cfg, message: v })} />
          <div className="wf-field-label">Notify</div>
          <select className="wf-select" aria-label="Who to notify" value={cfg.team_member_id || ''}
            onChange={(e) => { const next = { ...cfg, team_member_id: e.target.value }; if (!e.target.value) delete next.team_member_id; onConfigChange(next); }}>
            <option value="">Account owner</option>
            {teamMembers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <div className="wf-field-static">A note in the chat plus an email. Nothing is sent to the customer.</div>
        </div>
      )}

      {node.type === 'http_request' && <WebhookFields cfg={cfg} attributes={attributes} onConfigChange={onConfigChange} />}
      {node.type === 'http_request' && (
        <div className="wf-branches">
          {['success', 'failure'].map((outcome) => {
            const edge = outgoingEdges.find((e) => e.condition_type === outcome);
            return (
              <div key={outcome} className="wf-branch-row wf-cond-branch">
                <span className="wf-branch-dot" style={{ background: CONDITION_COLORS[outcome] }} />
                <span className="wf-branch-label">{FLOW_EDGE_TYPE_LABELS[outcome]} &rarr; {edge ? nodeLabel(findNode(edge.to_node_id)) : <span className="wf-branch-unrouted">drag from the dot</span>}</span>
                {edge && <button type="button" className="wf-branch-delete" onClick={() => onDeleteEdge(edge.id)} title="Remove branch">&times;</button>}
                <Handle type="source" position={Position.Right} id={`http-${outcome}`}
                  style={{ position: 'absolute', right: -9, top: '50%', transform: 'translateY(-50%)', background: CONDITION_COLORS[outcome] }} />
              </div>
            );
          })}
        </div>
      )}

      {node.type === 'condition' && <ConditionRules cfg={cfg} tags={tags} attributes={attributes} onConfigChange={onConfigChange} />}
      {node.type === 'condition' && (
        <div className="wf-branches">
          {['true', 'false'].map((outcome) => {
            const edge = outgoingEdges.find((e) => e.condition_type === outcome);
            return (
              <div key={outcome} className="wf-branch-row wf-cond-branch">
                <span className="wf-branch-dot" style={{ background: CONDITION_COLORS[outcome] }} />
                <span className="wf-branch-label">{FLOW_EDGE_TYPE_LABELS[outcome]} &rarr; {edge ? nodeLabel(findNode(edge.to_node_id)) : <span className="wf-branch-unrouted">drag from the dot</span>}</span>
                {edge && <button type="button" className="wf-branch-delete" onClick={() => onDeleteEdge(edge.id)} title="Remove branch">&times;</button>}
                <Handle type="source" position={Position.Right} id={`cond-${outcome}`}
                  style={{ position: 'absolute', right: -9, top: '50%', transform: 'translateY(-50%)', background: CONDITION_COLORS[outcome] }} />
              </div>
            );
          })}
        </div>
      )}

      {/* Non-button branches for a buttons node; single 'always' branch display for single-output types. */}
      {waitsLikeButtons && (
        <div className="wf-branches">
          {outgoingEdges.filter((e) => e.condition_type !== 'button_id').map((e) => (
            <BranchRow key={e.id} edge={e} targetLabel={nodeLabel(findNode(e.to_node_id))} onDelete={() => onDeleteEdge(e.id)} />
          ))}
          <AddBranchControl conditionType="keyword" otherNodes={otherNodes} onAdd={(targetId, kw) => onAddBranch('keyword', targetId, kw)} />
          {!outgoingEdges.some((e) => e.condition_type === 'default') && (
            <AddBranchControl conditionType="default" otherNodes={otherNodes} onAdd={(targetId) => onAddBranch('default', targetId)} />
          )}
          {!outgoingEdges.some((e) => e.condition_type === 'timeout') && (
            <AddBranchControl conditionType="timeout" otherNodes={otherNodes} onAdd={(targetId) => onAddBranch('timeout', targetId)} />
          )}
        </div>
      )}

      {alwaysEdge && (
        <div className="wf-branches">
          <BranchRow edge={alwaysEdge} targetLabel={nodeLabel(findNode(alwaysEdge.to_node_id))} onDelete={() => onDeleteEdge(alwaysEdge.id)} />
        </div>
      )}

      {/* capture_reply's optional "no reply arrived" escape hatch - same
          inline-picker pattern as send_interactive_buttons' timeout branch,
          since it's the one branch here that isn't a drag-from-handle. */}
      {(asks || node.type === 'send_form') && (
        <div className="wf-branches">
          {outgoingEdges.filter((e) => e.condition_type === 'timeout').map((e) => (
            <BranchRow key={e.id} edge={e} targetLabel={nodeLabel(findNode(e.to_node_id))} onDelete={() => onDeleteEdge(e.id)} />
          ))}
          {!outgoingEdges.some((e) => e.condition_type === 'timeout') && (
            <AddBranchControl conditionType="timeout" otherNodes={otherNodes} onAdd={(targetId) => onAddBranch('timeout', targetId)} />
          )}
        </div>
      )}

      {showAlwaysHandle && (
        <Handle type="source" position={Position.Right} id="always" style={{ background: CONDITION_COLORS.always }} />
      )}
    </div>
  );
}

// Buttons sub-field - each button gets its own labelled, draggable source
// handle (button_id edges are created by dragging FROM here, per Agent 2's
// separate-labelled-port-per-edge design). Adding/removing a button here
// also removes its now-orphaned edge in the same action (App.jsx's
// onConfigChange path), matching Typebot's confirmed deleteItem ->
// deleteConnectedEdgesDraft pairing rather than leaving a dangling edge
// for the validator to catch after the fact.
// Also used for a list step's options (max 10, titles 24): same handles and
// button_id branches, since a row tap is routed like a button tap.
function ButtonsField({ buttons, onChange, outgoingEdges, otherNodes, onDeleteEdge, max = 3, titleMax = 20, label = 'Buttons', idPrefix = 'btn' }) {
  const itemName = label === 'Buttons' ? 'Button' : 'Option';
  const nodeLabel = (nid) => {
    const n = otherNodes.find((x) => x.id === nid);
    return n ? `${nodeLabelOf(n)} - ${n.id.slice(0, 8)}` : '-';
  };
  return (
    <div className="wf-field nodrag">
      <div className="wf-field-label">{label} ({buttons.length}/{max})</div>
      {buttons.map((b, i) => {
        const edge = outgoingEdges.find((e) => e.condition_type === 'button_id' && e.condition_value === b.id);
        return (
          <div key={b.id} className="wf-button-row">
            <TextField
              className="wf-input-sm"
              aria-label={`${itemName} ${i + 1} name`}
              value={b.title}
              maxLength={titleMax}
              onCommit={(title) => onChange(buttons.map((x) => (x.id === b.id ? { ...x, title } : x)))}
              placeholder={`${itemName} ${i + 1}`}
            />
            <button
              type="button"
              aria-label={`Remove ${itemName.toLowerCase()} ${i + 1}`}
              className="wf-btn-sm wf-btn-danger"
              onClick={() => {
                onChange(buttons.filter((x) => x.id !== b.id));
                if (edge) onDeleteEdge(edge.id);
              }}
            >
              &times;
            </button>
            {edge ? (
              <span className="wf-branch-target">&rarr; {nodeLabel(edge.to_node_id)}</span>
            ) : (
              <span className="wf-branch-target wf-branch-unrouted">unrouted - drag from the dot</span>
            )}
            <Handle
              type="source"
              position={Position.Right}
              id={`button-${b.id}`}
              style={{ position: 'absolute', right: -9, top: '50%', transform: 'translateY(-50%)', background: CONDITION_COLORS.button_id }}
            />
          </div>
        );
      })}
      {buttons.length < max && (
        <button
          type="button"
          className="wf-btn-sm"
          onClick={() => onChange([...buttons, { id: `${idPrefix}_${Date.now()}_${buttons.length}`, title: '' }])}
        >
          + Add {itemName}
        </button>
      )}
    </div>
  );
}

// Webhook (mc-3b). Header values are write-only: the server stores them
// encrypted and sends back only { name, saved }; leaving a value box empty
// keeps the saved value.
function WebhookFields({ cfg, attributes, onConfigChange }) {
  const headers = cfg.headers || [];
  const saves = cfg.save || [];
  const set = (patch) => onConfigChange({ ...cfg, ...patch });
  const setHeader = (i, patch) => set({ headers: headers.map((h, j) => (j === i ? { ...h, ...patch } : h)) });
  const setSave = (i, patch) => set({ save: saves.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  return (
    <div className="wf-field nodrag">
      <div className="wf-field-label">Request</div>
      <div className="wf-button-row">
        <select className="wf-select-sm" aria-label="Method" value={cfg.method || 'POST'} onChange={(e) => set({ method: e.target.value })}>
          <option value="POST">POST</option>
          <option value="GET">GET</option>
        </select>
        <TextField className="wf-input-sm" aria-label="Address" type="url" placeholder="https://api.example.com/leads" value={cfg.url} onCommit={(v) => set({ url: v.trim() })} />
      </div>
      <div className="wf-field-label">Headers ({headers.length}/10)</div>
      {headers.map((h, i) => (
        <div key={i} className="wf-button-row">
          <TextField className="wf-input-sm" aria-label="Header name" maxLength={64} value={h.name} onCommit={(v) => setHeader(i, { name: v.trim() })} />
          <TextField className="wf-input-sm" aria-label="Header value" type="password" autoComplete="off" maxLength={1000} value={h.value}
            placeholder={h.saved ? 'saved - type to replace' : 'value'} onCommit={(v) => setHeader(i, { value: v || undefined })} />
          <button type="button" className="wf-branch-delete" aria-label="Remove header" onClick={() => set({ headers: headers.filter((_, j) => j !== i) })}>&times;</button>
        </div>
      ))}
      {headers.length < 10 && <button type="button" className="wf-btn-sm" onClick={() => set({ headers: [...headers, { name: '' }] })}>+ Add header</button>}
      {(cfg.method || 'POST') === 'POST' && (
        <>
          <div className="wf-field-label">JSON body</div>
          <TextField as="textarea" className="wf-textarea" rows={3} aria-label="JSON body" maxLength={10000} value={cfg.body} onCommit={(v) => set({ body: v })}
            placeholder={'{"name": "{{customer_name}}"}'} />
        </>
      )}
      <div className="wf-field-label">Save from the answer</div>
      {saves.map((s, i) => (
        <div key={i} className="wf-button-row">
          <TextField className="wf-input-sm" aria-label="Answer path" maxLength={200} placeholder="order.status" value={s.path} onCommit={(v) => setSave(i, { path: v.trim() })} />
          <select className="wf-select-sm" aria-label="Save into contact field" value={s.attribute_id || ''} onChange={(e) => setSave(i, { attribute_id: e.target.value })}>
            <option value="">Choose a field…</option>
            {attributes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <button type="button" className="wf-branch-delete" aria-label="Remove value" onClick={() => set({ save: saves.filter((_, j) => j !== i) })}>&times;</button>
        </div>
      ))}
      {saves.length < 10 && <button type="button" className="wf-btn-sm" onClick={() => set({ save: [...saves, { path: '', attribute_id: '' }] })}>+ Add value to save</button>}
      <div className="wf-field-static">Public https only, no redirects, 10 s limit. {'{{customer_name}}'} and {'{{customer_phone}}'} work in the address and body.</div>
    </div>
  );
}

// AI step (mc-7a): what the AI does, then its branches. classify reuses the
// randomizer's path rows (no shares) as outcomes; every mode has "Failed".
const AI_MODES = [['classify', 'Sort the message into outcomes'], ['extract', 'Pick out details into contact fields'], ['answer', "Answer from the AI Assistant's knowledge"]];
const AI_BRANCH_LABELS = { default: 'No outcome fits', always: 'Worked', failure: 'Failed' };
function AiStepFields({ cfg, attributes, onConfigChange, outgoingEdges, otherNodes, onDeleteEdge, targetLabel }) {
  const ids = cfg.attribute_ids || [];
  const setMode = (mode) => onConfigChange(mode === 'classify' ? { mode, instruction: cfg.instruction, paths: [{ id: 'outcome_1', label: '' }, { id: 'outcome_2', label: '' }] }
    : mode === 'extract' ? { mode, instruction: cfg.instruction, attribute_ids: [] } : { mode });
  const branches = cfg.mode === 'classify' ? ['default', 'failure'] : ['always', 'failure'];
  return (
    <>
      <div className="wf-field nodrag">
        <div className="wf-field-label">The AI should</div>
        <select className="wf-select" aria-label="What the AI step does" value={cfg.mode || ''} onChange={(e) => setMode(e.target.value)}>
          {AI_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {cfg.mode !== 'answer' && (
          <>
            <div className="wf-field-label">Instruction (optional)</div>
            <TextField className="wf-input" aria-label="Instruction" maxLength={500} value={cfg.instruction} placeholder="Fees, timings or something else?"
              onCommit={(v) => { const next = { ...cfg, instruction: v }; if (!v.trim()) delete next.instruction; onConfigChange(next); }} />
          </>
        )}
        {cfg.mode === 'extract' && (
          <>
            <div className="wf-field-label">Fill these contact fields (up to 5)</div>
            {attributes.map((a) => (
              <label key={a.id} className="wf-check-row">
                <input type="checkbox" checked={ids.includes(a.id)} disabled={!ids.includes(a.id) && ids.length >= 5}
                  onChange={(e) => onConfigChange({ ...cfg, attribute_ids: e.target.checked ? [...ids, a.id] : ids.filter((x) => x !== a.id) })} />
                {a.name} ({a.type})
              </label>
            ))}
          </>
        )}
        {cfg.mode === 'answer' && <div className="wf-field-static">Same knowledge, rules and hand-over as the AI Assistant.</div>}
        <div className="wf-field-static">Reads the latest message. Runs only for numbers in the AI pilot, after AI consent; counts toward the monthly AI limit.</div>
      </div>
      {cfg.mode === 'classify' && (
        <PathsField paths={cfg.paths || []} onChange={(paths) => onConfigChange({ ...cfg, paths })} weights={false} max={6} title="Outcomes" idPrefix="outcome"
          outgoingEdges={outgoingEdges} otherNodes={otherNodes} onDeleteEdge={onDeleteEdge} />
      )}
      <div className="wf-branches">
        {branches.map((outcome) => {
          const edge = outgoingEdges.find((e) => e.condition_type === outcome);
          return (
            <div key={outcome} className="wf-branch-row wf-cond-branch">
              <span className="wf-branch-dot" style={{ background: CONDITION_COLORS[outcome] }} />
              <span className="wf-branch-label">{AI_BRANCH_LABELS[outcome]} &rarr; {edge ? targetLabel(edge.to_node_id) : <span className="wf-branch-unrouted">drag from the dot</span>}</span>
              {edge && <button type="button" className="wf-branch-delete" onClick={() => onDeleteEdge(edge.id)} title="Remove branch">&times;</button>}
              <Handle type="source" position={Position.Right} id={outcome === 'failure' ? 'http-failure' : outcome}
                style={{ position: 'absolute', right: -9, top: '50%', transform: 'translateY(-50%)', background: CONDITION_COLORS[outcome] }} />
            </div>
          );
        })}
      </div>
    </>
  );
}

// Randomizer paths (mc-3): name + share each, a draggable handle per path.
// The AI step's outcomes use it without shares (weights false).
function PathsField({ paths, onChange, outgoingEdges, otherNodes, onDeleteEdge, weights = true, max = 5, title = 'Paths', idPrefix = 'path' }) {
  const total = paths.reduce((sum, p) => sum + (Number(p.weight) || 0), 0);
  const label = (nid) => { const n = otherNodes.find((x) => x.id === nid); return n ? `${nodeLabelOf(n)} - ${n.id.slice(0, 8)}` : '-'; };
  const update = (i, patch) => onChange(paths.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <div className="wf-field nodrag">
      <div className="wf-field-label">{weights ? `${title} (${total}% of 100%)` : title}</div>
      {paths.map((p, i) => {
        const edge = outgoingEdges.find((e) => e.condition_type === 'path' && e.condition_value === p.id);
        return (
          <div key={p.id} className="wf-button-row">
            <TextField className="wf-input-sm" aria-label={weights ? 'Path name' : 'Outcome name'} maxLength={40} value={p.label} onCommit={(v) => update(i, { label: v })} />
            {weights && (
              <TextField className="wf-input-sm wf-input-pct" type="number" min="0" max="100" aria-label="Share (%)" value={p.weight}
                onCommit={(v) => update(i, { weight: Math.round(Number(v)) })} />
            )}
            {paths.length > 2 && (
              <button type="button" className="wf-btn-sm wf-btn-danger" aria-label={weights ? 'Remove path' : 'Remove outcome'}
                onClick={() => { onChange(paths.filter((x) => x.id !== p.id)); if (edge) onDeleteEdge(edge.id); }}>&times;</button>
            )}
            <span className={`wf-branch-target ${edge ? '' : 'wf-branch-unrouted'}`}>{edge ? <>&rarr; {label(edge.to_node_id)}</> : 'drag from the dot'}</span>
            <Handle type="source" position={Position.Right} id={`path-${p.id}`}
              style={{ position: 'absolute', right: -9, top: '50%', transform: 'translateY(-50%)', background: CONDITION_COLORS.path }} />
          </div>
        );
      })}
      {paths.length < max && (
        <button type="button" className="wf-btn-sm" onClick={() => onChange([...paths, weights ? { id: `${idPrefix}_${Date.now()}`, label: '', weight: 0 } : { id: `${idPrefix}_${Date.now()}`, label: '' }])}>+ Add {weights ? 'path' : 'outcome'}</button>
      )}
    </div>
  );
}
