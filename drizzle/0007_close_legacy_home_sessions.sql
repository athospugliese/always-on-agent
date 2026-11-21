UPDATE sessions s
SET status = 'closed', updated_at = now()
FROM agents a
WHERE a.id = s.agent_id
  AND s.conversation_id = a.home_conversation_id
  AND s.status <> 'closed'
  AND s.pending_state IS NULL;
