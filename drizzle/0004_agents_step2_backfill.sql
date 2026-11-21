DO $$
DECLARE
  v_org_id uuid;
  v_agent_id uuid;
  v_version_id uuid;
  v_conversation_id uuid;
BEGIN
  SELECT id INTO v_org_id FROM orgs ORDER BY created_at LIMIT 1;
  IF v_org_id IS NULL THEN
    v_org_id := gen_random_uuid();
    INSERT INTO orgs (id, name) VALUES (v_org_id, 'Org padrão');
  END IF;

  INSERT INTO people (id, org_id, display_name)
  SELECT DISTINCT user_id, v_org_id, 'Dono'
  FROM (
    SELECT user_id FROM memory
    UNION SELECT user_id FROM events
    UNION SELECT user_id FROM sessions
    UNION SELECT user_id FROM timers
    UNION SELECT user_id FROM outbox
    UNION SELECT user_id FROM approvals
  ) AS legacy
  ON CONFLICT (id) DO NOTHING;

  SELECT id, home_conversation_id INTO v_agent_id, v_conversation_id
  FROM agents WHERE org_id = v_org_id AND slug = 'ferro';
  IF v_agent_id IS NULL THEN
    v_agent_id := gen_random_uuid();
    v_conversation_id := gen_random_uuid();
    INSERT INTO agents (id, org_id, slug, display_name, home_conversation_id)
    VALUES (v_agent_id, v_org_id, 'ferro', 'Ferrobô', v_conversation_id);

    v_version_id := gen_random_uuid();
    INSERT INTO agent_versions (id, agent_id, version, instructions, model, tool_names)
    VALUES (
      v_version_id,
      v_agent_id,
      1,
      'Você é um agente always-on. Você acorda para runs curtas, trata os eventos novos e volta a dormir.' || chr(10) ||
      'Cada run recebe um lote de eventos. Responda ao lote como um todo, em uma única resposta quando possível.' || chr(10) ||
      'A única forma de falar com o usuário é a tool send. Texto fora dela não chega a ninguém.' || chr(10) ||
      'Se não houver nada útil a dizer, não chame send: ficar em silêncio é uma resposta válida.' || chr(10) ||
      'Responda em português, de forma curta e direta.',
      'fast',
      ARRAY[
        'send',
        'memory_read', 'memory_list', 'memory_write',
        'timer_followup', 'timer_schedule', 'timer_list', 'timer_cancel',
        'webhook_post'
      ]
    );
    INSERT INTO agent_active_versions (agent_id, agent_version_id)
    VALUES (v_agent_id, v_version_id);
  END IF;

  UPDATE events SET
    org_id = v_org_id,
    agent_id = v_agent_id,
    conversation_id = v_conversation_id,
    person_id = CASE WHEN source = 'timer' THEN NULL ELSE user_id END
  WHERE agent_id IS NULL;

  UPDATE timers SET
    org_id = v_org_id,
    agent_id = v_agent_id,
    conversation_id = v_conversation_id,
    person_id = user_id
  WHERE agent_id IS NULL;

  UPDATE sessions SET
    org_id = v_org_id,
    agent_id = v_agent_id,
    conversation_id = v_conversation_id
  WHERE agent_id IS NULL;

  UPDATE outbox SET
    org_id = v_org_id,
    agent_id = v_agent_id,
    conversation_id = v_conversation_id
  WHERE agent_id IS NULL;

  UPDATE approvals SET
    org_id = v_org_id,
    agent_id = v_agent_id,
    conversation_id = v_conversation_id,
    person_id = user_id
  WHERE agent_id IS NULL;

  UPDATE memory SET
    id = gen_random_uuid(),
    org_id = v_org_id,
    scope = 'person',
    agent_id = v_agent_id,
    person_id = user_id
  WHERE id IS NULL;
END $$;
