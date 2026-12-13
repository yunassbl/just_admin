import { labels } from '../../config/labels';
import type { ItemNote } from '../../api/contracts';
import { date } from '../../shared/ui/format';

type NoteIdentity = Pick<ItemNote, 'authorName' | 'createdAt'>;
const identity = (note: NoteIdentity, formatDate: typeof date) =>
  `${note.authorName} · ${formatDate(note.createdAt)} 작성 메모`;

export const notesLabels = {
  ...labels.notes,
  updatedAt: '수정됨',
  editLabel: (note: NoteIdentity, formatDate = date) =>
    `${identity(note, formatDate)} 수정`,
  deleteLabel: (note: NoteIdentity, formatDate = date) =>
    `${identity(note, formatDate)} 삭제`,
};
