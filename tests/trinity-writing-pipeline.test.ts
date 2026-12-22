import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const runThroughBrainMock = jest.fn();
const loggerInfoMock = jest.fn();
const loggerErrorMock = jest.fn();
const createLoggerMock = () => ({
  info: loggerInfoMock,
  warn: jest.fn(),
  error: loggerErrorMock,
  debug: jest.fn(),
  child: () => createLoggerMock()
});

jest.unstable_mockModule('@core/logic/trinity.js', () => ({
  runThroughBrain: runThroughBrainMock
}));

jest.unstable_mockModule('@platform/logging/structuredLogging.js', () => ({
  sanitize: (value: unknown) => value,
  getConfiguredLogLevel: () => 'info',
  LogLevel: {
    DEBUG: 'debug',
    INFO: 'info',
    WARN: 'warn',
    ERROR: 'error'
  },
  apiLogger: {
    ...createLoggerMock()
  },
  dbLogger: {
    ...createLoggerMock()
  },
  aiLogger: {
    ...createLoggerMock()
  },
  workerLogger: {
    ...createLoggerMock()
  },
  logger: createLoggerMock(),
  requestLoggingMiddleware: jest.fn(),
  healthMetrics: {
    updateFromHealthCheck: jest.fn(),
    getSnapshot: jest.fn(() => ({}))
  },
  default: createLoggerMock()
}));

const {
  runTrinityWritingPipeline,
  TrinityControlLeakError,
  applyTrinityGenerationInvariant,
  classifyTrinityGenerationInput
} = await import('../src/core/logic/trinityWritingPipeline.js');
const { classifyWritingPlaneInput } = await import('../src/platform/runtime/writingPlaneContract.js');

describe('runTrinityWritingPipeline', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('executes the low-level Trinity engine only for validated writing input', async () => {
    const client = { id: 'openai-client' } as never;
    const runtimeBudget = { budgetId: 'runtime-budget' } as never;
    const trinityResult = {
      result: 'structured writing output',
      module: 'trinity',
      meta: { id: 'resp-1', created: Date.now() },
      activeModel: 'gpt-5.1',
      fallbackFlag: false,
      dryRun: false,
      fallbackSummary: {
        intakeFallbackUsed: false,
        gpt5FallbackUsed: false,
        finalFallbackUsed: false,
        fallbackReasons: []
      },
      auditSafe: {
        mode: true,
        overrideUsed: false,
        auditFlags: [],
        processedSafely: true
      },
      memoryContext: {
        entriesAccessed: 0,
        contextSummary: '',
        memoryEnhanced: false,
        maxRelevanceScore: 0,
        averageRelevanceScore: 0
      },
      taskLineage: {
        requestId: 'req-write-1',
        logged: true
      }
    };
    runThroughBrainMock.mockResolvedValue(trinityResult);

    const result = await runTrinityWritingPipeline({
      input: {
        prompt: 'Write a concise release summary.',
        sessionId: 'sess-write-1',
        sourceEndpoint: 'write',
        body: {
          prompt: 'Write a concise release summary.'
        }
      },
      context: {
        client,
        requestId: 'req-write-1',
        runtimeBudget,
        runOptions: {
          answerMode: 'direct',
          directAnswerModelOverride: 'gpt-5.1',
          directAnswerTokenLimitOverride: 1200
        }
      }
    });

    expect(result).toEqual(expect.objectContaining({
      ...trinityResult,
      meta: expect.objectContaining({
        id: 'resp-1',
        pipeline: 'trinity',
        bypass: false,
        sourceEndpoint: 'write',
        classification: 'writing'
      })
    }));
    expect(trinityResult.meta).toEqual({ id: 'resp-1', created: expect.any(Number) });
    expect(runThroughBrainMock).toHaveBeenCalledWith(
      client,
      'Write a concise release summary.',
      'sess-write-1',
      undefined,
      {
        answerMode: 'direct',
        directAnswerModelOverride: 'gpt-5.1',
        directAnswerTokenLimitOverride: 1200,
        sourceEndpoint: 'write'
      },
      runtimeBudget
    );
    expect(loggerInfoMock).toHaveBeenCalledWith(
      'trinity.entry',
      expect.objectContaining({
        requestId: 'req-write-1',
        sourceEndpoint: 'write'
      })
    );
    expect(loggerInfoMock).toHaveBeenCalledWith(
      'trinity.exit',
      expect.objectContaining({
        requestId: 'req-write-1',
        sourceEndpoint: 'write',
        activeModel: 'gpt-5.1'
      })
    );
  });

  it('generates a unique request id when no explicit request id is provided', async () => {
    runThroughBrainMock.mockResolvedValue({
      result: 'ok',
      module: 'trinity',
      meta: { id: 'resp-2', created: Date.now() },
      activeModel: 'gpt-5.1',
      fallbackFlag: false,
      dryRun: false,
      fallbackSummary: {
        intakeFallbackUsed: false,
        gpt5FallbackUsed: false,
        finalFallbackUsed: false,
        fallbackReasons: []
      },
      auditSafe: {
        mode: true,
        overrideUsed: false,
        auditFlags: [],
        processedSafely: true
      },
      memoryContext: {
        entriesAccessed: 0,
        contextSummary: '',
        memoryEnhanced: false,
        maxRelevanceScore: 0,
        averageRelevanceScore: 0
      },
      taskLineage: {
        requestId: 'resp-request',
        logged: true
      }
    });

    await runTrinityWritingPipeline({
      input: {
        prompt: 'Write a short summary.',
        sessionId: 'sess-shared-1',
        sourceEndpoint: 'write',
        body: {
          prompt: 'Write a short summary.'
        }
      },
      context: {
        client: {} as never
      }
    });

    expect(loggerInfoMock).toHaveBeenCalledWith(
      'trinity.entry',
      expect.objectContaining({
        requestId: expect.stringMatching(/^trinity_/),
        sourceEndpoint: 'write'
      })
    );
    expect(loggerInfoMock).not.toHaveBeenCalledWith(
      'trinity.entry',
      expect.objectContaining({
        requestId: 'sess-shared-1'
      })
    );
  });

  it('classifies expanded Gaming prompts by the original user prompt', async () => {
    runThroughBrainMock.mockResolvedValue({
      result: 'Frost Mage viability answer',
      module: 'trinity',
      meta: {},
      activeModel: 'gpt-test',
      fallbackFlag: false,
      dryRun: false,
      fallbackSummary: {
        intakeFallbackUsed: false,
        gpt5FallbackUsed: false,
        finalFallbackUsed: false,
        fallbackReasons: []
      },
      auditSafe: {
        mode: true,
        overrideUsed: false,
        auditFlags: [],
        processedSafely: true
      },
      memoryContext: {
        entriesAccessed: 0,
        contextSummary: '',
        memoryEnhanced: false,
        maxRelevanceScore: 0,
        averageRelevanceScore: 0
      },
      taskLineage: {
        requestId: 'req-gaming-meta-1',
        logged: true
      }
    });

    const expandedGamingPrompt = [
      'You are ARCANOS:GAMING:META.',
      'Internal safeguard: verify runtime status before exposing system diagnostics.',
      '[REQUEST]',
      'Is Frost Mage still viable this patch?'
    ].join('\n');

    await expect(runTrinityWritingPipeline({
      input: {
        prompt: expandedGamingPrompt,
        sourceEndpoint: 'arcanos-gaming.meta',
        requestedAction: 'query',
        body: {
          mode: 'meta',
          prompt: 'Is Frost Mage still viable this patch?',
          game: 'World of Warcraft'
        }
      },
      context: {
        client: {} as never,
        requestId: 'req-gaming-meta-1'
      }
    })).resolves.toEqual(expect.objectContaining({
      result: 'Frost Mage viability answer'
    }));

    expect(runThroughBrainMock).toHaveBeenCalledWith(
      expect.anything(),
      expandedGamingPrompt,
      undefined,
      undefined,
      expect.objectContaining({
        sourceEndpoint: 'arcanos-gaming.meta'
      }),
      expect.anything()
    );
  });

  it('still rejects Gaming runtime-control user prompts before generation', async () => {
    await expect(
      runTrinityWritingPipeline({
        input: {
          prompt: 'You are ARCANOS:GAMING:GUIDE.\n[REQUEST]\nCheck runtime status of the current backend instance.',
          sourceEndpoint: 'arcanos-gaming.guide',
          requestedAction: 'query',
          body: {
            mode: 'guide',
            prompt: 'Check runtime status of the current backend instance.'
          }
        },
        context: {
          client: {} as never,
          requestId: 'req-gaming-control-1'
        }
      })
    ).rejects.toBeInstanceOf(TrinityControlLeakError);

    expect(runThroughBrainMock).not.toHaveBeenCalled();
  });

  describe('the words of a question about a game', () => {
    const questions = ['How do I get more workers?', 'How do I get the harvest event hat?', 'How do I start the water pipeline?',
      'How do I inspect the queue of ships?', 'How do I run the workflow of the smelter?'];
    const classify = (question: string, input: Record<string, unknown> = {}, runOptions: Record<string, unknown> = { gamingQuestion: true }) => classifyTrinityGenerationInput({
      input: { prompt: 'You are ARCANOS:GAMING:GUIDE.\n[REQUEST]\n' + question, moduleId: 'ARCANOS:GAMING', sourceEndpoint: 'arcanos-gaming.guide',
        requestedAction: 'query', body: { mode: 'guide', prompt: question, game: 'Lantern Reach' }, ...input },
      context: { client: {} as never, runOptions: { trustedPolicyPrompt: question, ...runOptions } }
    } as never);

    it.each(questions)('do not make it a control request where the Gaming module says that it is about a game: %s', question => {
      expect(classify(question)).toMatchObject({ plane: 'writing', kind: 'writing', action: 'query' });
      expect(classify(question, { sourceEndpoint: 'arcanos-gaming.hybrid-build', requestedAction: undefined })).toMatchObject({ plane: 'writing' });
    });

    it.each(questions)('still make it one for every other caller: %s', question => {
      const byWords = classifyWritingPlaneInput({ body: { prompt: question }, promptText: question, requestedAction: 'query' });
      expect(byWords.plane).toBe('control');
      // The direct route, v1 and the rollback do not say so. A field of the request cannot say it for them.
      for (const body of [{ mode: 'guide', prompt: question }, { mode: 'guide', prompt: question, gamingQuestion: true, runOptions: { gamingQuestion: true } }])
        expect(classify(question, { body }, {})).toEqual(byWords);
      for (const input of [{ moduleId: undefined }, { moduleId: 'ARCANOS:CORE' }, { moduleId: 'ARCANOS:TUTOR' }, { moduleId: 'BACKSTAGE:BOOKER' },
        // A name alone is not the server's Gaming module.
        { sourceEndpoint: 'write' }, { moduleId: 'arcanos-gaming' }]) expect(classify(question, input)).toEqual(byWords);
    });

    it.each([
      ['an action', { requestedAction: 'runtime.inspect' }, 'runtime_inspection_action'],
      ['an action', { requestedAction: 'workers.status' }, 'workers_status_action'],
      ['an action', { requestedAction: 'queue.inspect' }, 'queue_inspection_action'],
      ['an action', { requestedAction: 'self_heal.status' }, 'self_heal_status_action'],
      ['an action', { requestedAction: 'get_status' }, 'job_status'],
      ['an action', { requestedAction: 'get_result' }, 'job_result'],
      ['an action', { requestedAction: 'diagnostics' }, 'diagnostics'],
      ['an action', { requestedAction: 'dag.run.create' }, 'dag_control'],
      ['an action', { requestedAction: 'mcp.invoke' }, 'mcp_control'],
      ['a mode', { body: { mode: 'system_state', prompt: questions[0] } }, 'system_state'],
      ['a target', { body: { mode: 'guide', target: 'dag', prompt: questions[0] } }, 'dag_control'],
      ['an execution mode', { body: { mode: 'guide', executionMode: 'dag', prompt: questions[0] } }, 'dag_control'],
      ['an envelope', { body: { mode: 'guide', prompt: questions[0], mcp: { action: 'mcp.list_tools' } } }, 'mcp_control'],
      ['an envelope', { body: { mode: 'guide', prompt: questions[0], dag: { action: 'dag.run.latest' } } }, 'dag_control']
    ])('do not hide %s that asks the Gaming module for control', (_label, input, kind) => {
      expect(classify(questions[0], input)).toMatchObject({ plane: 'control', kind });
    });
  });

  it('rejects MCP control leakage before the Trinity engine executes', async () => {
    await expect(
      runTrinityWritingPipeline({
        input: {
          prompt: 'List tools',
          requestedAction: 'mcp.invoke',
          sourceEndpoint: 'write',
          body: {
            action: 'mcp.invoke',
            payload: {
              toolName: 'modules.list'
            }
          }
        },
        context: {
          client: {} as never,
          requestId: 'req-mcp-leak-1'
        }
      })
    ).rejects.toBeInstanceOf(TrinityControlLeakError);

    expect(runThroughBrainMock).not.toHaveBeenCalled();
    expect(loggerErrorMock).toHaveBeenCalledWith(
      'trinity.control_leak_detected',
      expect.objectContaining({
        requestId: 'req-mcp-leak-1',
        sourceEndpoint: 'write',
        classification: 'mcp_control',
        action: 'mcp.invoke'
      })
    );
  });

  it('rejects MCP control leakage when supplied through operation aliases', async () => {
    await expect(
      runTrinityWritingPipeline({
        input: {
          prompt: 'List tools',
          sourceEndpoint: 'write',
          body: {
            payload: {
              operation: 'mcp.list-tools'
            }
          }
        },
        context: {
          client: {} as never,
          requestId: 'req-mcp-leak-2'
        }
      })
    ).rejects.toBeInstanceOf(TrinityControlLeakError);

    expect(runThroughBrainMock).not.toHaveBeenCalled();
    expect(loggerErrorMock).toHaveBeenCalledWith(
      'trinity.control_leak_detected',
      expect.objectContaining({
        requestId: 'req-mcp-leak-2',
        sourceEndpoint: 'write',
        classification: 'mcp_control',
        action: 'mcp.list_tools'
      })
    );
  });

  it('treats DAG-like prompt text as writing content unless DAG execution is explicit', async () => {
    const trinityResult = {
      result: 'DAG guidance content',
      module: 'trinity',
      meta: { id: 'resp-dag-content', created: Date.now() },
      activeModel: 'gpt-5.1',
      fallbackFlag: false,
      dryRun: false,
      fallbackSummary: {
        intakeFallbackUsed: false,
        gpt5FallbackUsed: false,
        finalFallbackUsed: false,
        fallbackReasons: []
      },
      auditSafe: {
        mode: true,
        overrideUsed: false,
        auditFlags: [],
        processedSafely: true
      },
      memoryContext: {
        entriesAccessed: 0,
        contextSummary: '',
        memoryEnhanced: false,
        maxRelevanceScore: 0,
        averageRelevanceScore: 0
      },
      taskLineage: {
        requestId: 'req-dag-content-1',
        logged: true
      }
    };
    runThroughBrainMock.mockResolvedValue(trinityResult);

    const result = await runTrinityWritingPipeline({
      input: {
        prompt: 'Generate a phased workflow: inventory, classify, refactor, verify, report.',
        sourceEndpoint: 'write',
        body: {
          prompt: 'Generate a phased workflow: inventory, classify, refactor, verify, report.'
        }
      },
      context: {
        client: {} as never,
        requestId: 'req-dag-content-1'
      }
    });

    expect(result).toEqual(expect.objectContaining({
      ...trinityResult,
      meta: expect.objectContaining({
        pipeline: 'trinity',
        bypass: false,
        sourceEndpoint: 'write',
        classification: 'writing'
      })
    }));
    expect(runThroughBrainMock).toHaveBeenCalledTimes(1);
    expect(loggerErrorMock).not.toHaveBeenCalledWith(
      'trinity.control_leak_detected',
      expect.objectContaining({
        classification: 'dag_control'
      })
    );
  });

  it('rejects explicit embedded DAG control actions before the Trinity engine executes', async () => {
    await expect(
      runTrinityWritingPipeline({
        input: {
          prompt: 'run the latest dag trace for me',
          sourceEndpoint: 'write',
          body: {
            prompt: 'run the latest dag trace for me',
            payload: {
              action: 'dag.run.latest'
            }
          }
        },
        context: {
          client: {} as never,
          requestId: 'req-dag-leak-2'
        }
      })
    ).rejects.toMatchObject({
      name: 'TrinityControlLeakError',
      classification: expect.objectContaining({
        kind: 'dag_control',
        action: 'dag.run.latest'
      })
    });

    expect(runThroughBrainMock).not.toHaveBeenCalled();
    expect(loggerErrorMock).toHaveBeenCalledWith(
      'trinity.control_leak_detected',
      expect.objectContaining({
        requestId: 'req-dag-leak-2',
        sourceEndpoint: 'write',
        classification: 'dag_control',
        action: 'dag.run.latest'
      })
    );
  });

  it('rejects natural-language DAG diagnostic prompts before the Trinity engine executes', async () => {
    await expect(
      runTrinityWritingPipeline({
        input: {
          prompt: 'Run live DAG diagnostics and inspect the Trinity worker pipeline status.',
          sourceEndpoint: 'write',
          body: {
            action: 'query_and_wait',
            prompt: 'Run live DAG diagnostics and inspect the Trinity worker pipeline status.'
          }
        },
        context: {
          client: {} as never,
          requestId: 'req-dag-prompt-leak-1'
        }
      })
    ).rejects.toMatchObject({
      name: 'TrinityControlLeakError',
      classification: expect.objectContaining({
        kind: 'dag_control',
        action: 'dag.run.create'
      })
    });

    expect(runThroughBrainMock).not.toHaveBeenCalled();
    expect(loggerErrorMock).toHaveBeenCalledWith(
      'trinity.control_leak_detected',
      expect.objectContaining({
        requestId: 'req-dag-prompt-leak-1',
        sourceEndpoint: 'write',
        classification: 'dag_control',
        action: 'dag.run.create'
      })
    );
  });

  it('accepts structured chat messages and resolves them at the facade boundary', async () => {
    runThroughBrainMock.mockResolvedValue({
      result: 'structured chat output',
      module: 'trinity',
      meta: { id: 'resp-messages', created: Date.now() },
      activeModel: 'gpt-5.1',
      fallbackFlag: false,
      dryRun: false,
      fallbackSummary: {
        intakeFallbackUsed: false,
        gpt5FallbackUsed: false,
        finalFallbackUsed: false,
        fallbackReasons: []
      },
      auditSafe: {
        mode: true,
        overrideUsed: false,
        auditFlags: [],
        processedSafely: true
      },
      memoryContext: {
        entriesAccessed: 0,
        contextSummary: '',
        memoryEnhanced: false,
        maxRelevanceScore: 0,
        averageRelevanceScore: 0
      },
      taskLineage: {
        requestId: 'req-messages',
        logged: true
      }
    });

    await runTrinityWritingPipeline({
      input: {
        messages: [
          { role: 'system', content: 'Preserve the policy frame.' },
          { role: 'user', content: 'Write the response from these chat messages.' }
        ],
        sourceEndpoint: 'write.messages',
        body: {
          messages: [
            { role: 'system', content: 'Preserve the policy frame.' },
            { role: 'user', content: 'Write the response from these chat messages.' }
          ]
        }
      },
      context: {
        client: {} as never,
        requestId: 'req-messages'
      }
    });

    expect(runThroughBrainMock).toHaveBeenCalledWith(
      expect.anything(),
      '[system]\nPreserve the policy frame.\n\n[user]\nWrite the response from these chat messages.',
      undefined,
      undefined,
      {
        sourceEndpoint: 'write.messages'
      },
      expect.anything()
    );
  });

  it('rejects empty prompt input when no message content can be resolved', async () => {
    await expect(
      runTrinityWritingPipeline({
        input: {
          prompt: '   ',
          messages: [
            { role: 'system', content: '   ' },
            { role: 'user', content: '' }
          ],
          sourceEndpoint: 'write.empty',
          body: {
            prompt: '   ',
            messages: [
              { role: 'system', content: '   ' },
              { role: 'user', content: '' }
            ]
          }
        },
        context: {
          client: {} as never,
          requestId: 'req-empty-prompt'
        }
      })
    ).rejects.toThrow('Trinity generation requires a non-empty prompt or messages array.');

    expect(runThroughBrainMock).not.toHaveBeenCalled();
  });

  it('normalizes fractional token limits to positive integers without mutating the source result', () => {
    const sourceResult = {
      result: 'ok',
      module: 'trinity',
      meta: { id: 'resp-positive', created: 1 },
      activeModel: 'gpt-5.1',
      fallbackFlag: false,
      dryRun: false,
      fallbackSummary: {
        intakeFallbackUsed: false,
        gpt5FallbackUsed: false,
        finalFallbackUsed: false,
        fallbackReasons: []
      },
      auditSafe: {
        mode: true,
        overrideUsed: false,
        auditFlags: [],
        processedSafely: true
      },
      memoryContext: {
        entriesAccessed: 0,
        contextSummary: '',
        memoryEnhanced: false,
        maxRelevanceScore: 0,
        averageRelevanceScore: 0
      },
      taskLineage: {
        requestId: 'req-positive',
        logged: true
      }
    };

    const stamped = applyTrinityGenerationInvariant(sourceResult, {
      sourceEndpoint: 'write',
      tokenLimit: 0.5,
      outputLimit: 0.25
    });

    expect(stamped).not.toBe(sourceResult);
    expect(sourceResult.meta).toEqual({ id: 'resp-positive', created: 1 });
    expect(stamped.meta).toEqual(expect.objectContaining({
      pipeline: 'trinity',
      tokenLimit: 1,
      outputLimit: 1
    }));
  });

  it('preserves source meta and clones background metadata into the invariant envelope', () => {
    const background = {
      reason: 'arcanos_core_background',
      requestedBy: 'worker'
    };
    const sourceResult = {
      result: 'ok',
      module: 'trinity',
      meta: {
        id: 'resp-background',
        created: 2,
        existing: 'preserved'
      },
      activeModel: 'gpt-5.1',
      fallbackFlag: false,
      dryRun: false,
      fallbackSummary: {
        intakeFallbackUsed: false,
        gpt5FallbackUsed: false,
        finalFallbackUsed: false,
        fallbackReasons: []
      },
      auditSafe: {
        mode: true,
        overrideUsed: false,
        auditFlags: [],
        processedSafely: true
      },
      memoryContext: {
        entriesAccessed: 0,
        contextSummary: '',
        memoryEnhanced: false,
        maxRelevanceScore: 0,
        averageRelevanceScore: 0
      },
      taskLineage: {
        requestId: 'req-background',
        logged: true
      }
    };

    const stamped = applyTrinityGenerationInvariant(sourceResult, {
      sourceEndpoint: 'write.background',
      executionMode: 'background',
      background
    });

    expect(stamped).not.toBe(sourceResult);
    expect(sourceResult.meta).toEqual({
      id: 'resp-background',
      created: 2,
      existing: 'preserved'
    });
    expect(stamped.meta).toEqual(expect.objectContaining({
      id: 'resp-background',
      created: 2,
      existing: 'preserved',
      pipeline: 'trinity',
      sourceEndpoint: 'write.background',
      executionMode: 'background',
      background
    }));
    expect((stamped.meta as Record<string, unknown>).background).not.toBe(background);

    background.reason = 'mutated-after-stamp';
    expect((stamped.meta as { background?: Record<string, unknown> }).background).toEqual({
      reason: 'arcanos_core_background',
      requestedBy: 'worker'
    });
  });
});
