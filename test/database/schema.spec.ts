import { getTableConfig } from 'drizzle-orm/pg-core';
import { attendances, conversationParticipants, messages, requestLogs } from 'src/database/schema';

/** Index names declared in each table's extra-config callback. */
const indexNames = (table: Parameters<typeof getTableConfig>[0]) =>
  getTableConfig(table).indexes.map((i) => i.config.name);

describe('chỉ mục trong schema', () => {
  it('khai báo chỉ mục duy nhất session/student trên attendances', () => {
    expect(indexNames(attendances)).toEqual(['attendances_session_student_unique']);
  });

  it('khai báo chỉ mục duy nhất người tham gia trên conversation_participants', () => {
    expect(indexNames(conversationParticipants)).toEqual(['conversation_participants_unique']);
  });

  it('khai báo chỉ mục dòng thời gian hội thoại trên messages', () => {
    expect(indexNames(messages)).toEqual(['messages_conversation_id_created_at_idx']);
  });

  it('khai báo chỉ mục dòng thời gian correlation và service trên request_logs', () => {
    expect(indexNames(requestLogs)).toEqual([
      'request_logs_correlation_id_idx',
      'request_logs_service_name_created_at_idx',
    ]);
  });
});
