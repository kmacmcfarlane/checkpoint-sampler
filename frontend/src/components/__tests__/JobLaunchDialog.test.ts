import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick, type VNode } from 'vue'
import { NModal, NSelect, NButton, NCheckbox } from 'naive-ui'
import JobLaunchDialog from '../JobLaunchDialog.vue'
import StudyEditor from '../StudyEditor.vue'
import type { TrainingRun, Study, SampleJob, WorkflowSummary } from '../../api/types'

// Mock the api client module
vi.mock('../../api/client', () => ({
  apiClient: {
    getTrainingRuns: vi.fn(),
    getCheckpointTrainingRuns: vi.fn(),
    listSampleJobs: vi.fn(),
    listWorkflows: vi.fn(),
    listStudies: vi.fn(),
    getComfyUIModels: vi.fn(),
    getBaseModels: vi.fn(),
    getConfig: vi.fn(),
    createSampleJob: vi.fn(),
    createStudy: vi.fn(),
    updateStudy: vi.fn(),
    deleteStudy: vi.fn(),
    getCheckpointMetadata: vi.fn(),
    validateTrainingRun: vi.fn(),
    getStudyAvailability: vi.fn(),
  },
}))

import { apiClient } from '../../api/client'
import { GENERATE_INPUTS_STORAGE_KEY } from '../../composables/useGenerateInputsPersistence'
import type { GenerateInputsState } from '../../composables/useGenerateInputsPersistence'

const mockGetCheckpointTrainingRuns = apiClient.getCheckpointTrainingRuns as ReturnType<typeof vi.fn>
const mockListSampleJobs = apiClient.listSampleJobs as ReturnType<typeof vi.fn>
const mockListWorkflows = apiClient.listWorkflows as ReturnType<typeof vi.fn>
const mockListStudies = apiClient.listStudies as ReturnType<typeof vi.fn>
const mockGetComfyUIModels = apiClient.getComfyUIModels as ReturnType<typeof vi.fn>
const mockGetBaseModels = apiClient.getBaseModels as ReturnType<typeof vi.fn>
const mockCreateSampleJob = apiClient.createSampleJob as ReturnType<typeof vi.fn>
const mockGetCheckpointMetadata = apiClient.getCheckpointMetadata as ReturnType<typeof vi.fn>
const mockValidateTrainingRun = apiClient.validateTrainingRun as ReturnType<typeof vi.fn>
const mockGetStudyAvailability = apiClient.getStudyAvailability as ReturnType<typeof vi.fn>
const mockGetConfig = apiClient.getConfig as ReturnType<typeof vi.fn>

// Training run without samples (gray)
const runEmpty: TrainingRun = {
  id: 'run-1',
  name: 'qwen/psai4rt-v0.3.0',
  checkpoint_count: 5,
    kind: 'checkpoint',
  has_samples: false,
  checkpoints: [
    { filename: 'checkpoint1.safetensors', step_number: 1000, has_samples: false },
    { filename: 'checkpoint2.safetensors', step_number: 2000, has_samples: false },
  ],
}

// Training run with samples (green)
const runWithSamples: TrainingRun = {
  id: 'run-2',
  name: 'qwen/psai4rt-v0.4.0',
  checkpoint_count: 3,
    kind: 'checkpoint',
  has_samples: true,
  checkpoints: [
    { filename: 'chk-a.safetensors', step_number: 1000, has_samples: true },
    { filename: 'chk-b.safetensors', step_number: 2000, has_samples: false },
    { filename: 'chk-c.safetensors', step_number: 3000, has_samples: true },
  ],
}

// Training run with a running job (blue)
const runRunning: TrainingRun = {
  id: 'run-3',
  name: 'qwen/psai4rt-v0.5.0',
  checkpoint_count: 2,
    kind: 'checkpoint',
  has_samples: false,
  checkpoints: [
    { filename: 'chk-x.safetensors', step_number: 500, has_samples: false },
  ],
}

const sampleWorkflows: WorkflowSummary[] = [
  {
    name: 'qwen-image.json',
    validation_state: 'valid',
    roles: { save_image: ['9'], unet_loader: ['4'] },
    warnings: [],
    lora_capable: false,
  },
  {
    name: 'auraflow-image.json',
    validation_state: 'valid',
    roles: { save_image: ['9'], unet_loader: ['4'], shift: ['3'] },
    warnings: [],
    lora_capable: false,
  },
  {
    name: 'invalid-workflow.json',
    validation_state: 'invalid',
    roles: {},
    warnings: ['Missing required roles'],
    lora_capable: false,
  },
  // S-148: LoRA-capable workflow (has lora_loader cs_role)
  {
    name: 'qwen-image-lora.json',
    validation_state: 'valid',
    roles: { save_image: ['9'], unet_loader: ['4'], lora_loader: ['10'] },
    warnings: [],
    lora_capable: true,
  },
]

const sampleStudies: Study[] = [
  {
    id: 'preset-1',
    name: 'Quick Test',
    prompt_prefix: '',
    prompts: [{ name: 'test', text: 'a photo' }],
    negative_prompt: 'bad quality',
    steps: [20],
    cfgs: [7.0],
    sampler_scheduler_pairs: [{ sampler: 'euler', scheduler: 'normal' }],
    seeds: [42],
    resolutions: [{ width: 1024, height: 1024 }],
    workflow_template: 'qwen-image.json',
    vaes: ['ae.safetensors'],
    text_encoders: ['clip_l.safetensors'],
    shifts: [],
    lora_strength_pairs: [{ strength_model: 1.0, strength_clip: 1.0 }],
    images_per_checkpoint: 1,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
  },
  {
    id: 'preset-2',
    name: 'Full Test',
    prompt_prefix: '',
    prompts: [
      { name: 'test1', text: 'a photo' },
      { name: 'test2', text: 'another photo' },
    ],
    negative_prompt: '',
    steps: [1, 4, 8],
    cfgs: [1.0, 7.0],
    sampler_scheduler_pairs: [
      { sampler: 'euler', scheduler: 'normal' },
      { sampler: 'dpmpp_2m', scheduler: 'karras' },
    ],
    seeds: [42, 420],
    resolutions: [{ width: 1024, height: 1024 }],
    workflow_template: '',
    vaes: [],
    text_encoders: [],
    shifts: [],
    lora_strength_pairs: [{ strength_model: 1.0, strength_clip: 1.0 }],
    images_per_checkpoint: 48,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
  },
]

// S-148: Study using the LoRA workflow template
const loraStudy: Study = {
  id: 'lora-study-1',
  name: 'LoRA Quick Test',
  prompt_prefix: '',
  prompts: [{ name: 'test', text: 'a photo' }],
  negative_prompt: '',
  steps: [20],
  cfgs: [7.0],
  sampler_scheduler_pairs: [{ sampler: 'euler', scheduler: 'normal' }],
  seeds: [42],
  resolutions: [{ width: 1024, height: 1024 }],
  workflow_template: 'qwen-image-lora.json',
  vaes: ['ae.safetensors'],
  text_encoders: ['clip_l.safetensors'],
  shifts: [],
  lora_strength_pairs: [{ strength_model: 1.0, strength_clip: 1.0 }],
  images_per_checkpoint: 1,
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
}

const allStudiesWithLora = [...sampleStudies, loraStudy]

const vaeModels = ['ae.safetensors', 'vae-ft-mse.safetensors']
const clipModels = ['clip_l.safetensors', 't5xxl_fp16.safetensors']
const unetModels = ['flux1-dev.safetensors', 'sd15-base.safetensors']

const runningJob: SampleJob = {
  id: 'job-running',
  training_run_name: 'qwen/psai4rt-v0.5.0',
  study_id: 'preset-1', study_name: 'Quick Test',
  workflow_name: 'qwen-image.json',
  vae: 'ae.safetensors',
  clip: 'clip_l.safetensors',
  status: 'running',
  total_items: 10,
  completed_items: 2,
  failed_items: 0,
  pending_items: 8,
  checkpoint_filenames: [],
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
}

// Training run with a pending (queued) job (activity=blue via dual-bead)
const pendingJob: SampleJob = {
  id: 'job-pending',
  training_run_name: 'qwen/psai4rt-v0.3.0',
  study_id: 'preset-1', study_name: 'Quick Test',
  workflow_name: 'qwen-image.json',
  vae: 'ae.safetensors',
  clip: 'clip_l.safetensors',
  status: 'pending',
  total_items: 10,
  completed_items: 0,
  failed_items: 0,
  pending_items: 10,
  checkpoint_filenames: [],
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
}

// S-148: LoRA training run
const runLora: TrainingRun = {
  id: 'run-4',
  name: 'my-lora-adapter-v1',
  kind: 'lora',
  checkpoint_count: 2,
  has_samples: false,
  checkpoints: [
    { filename: 'lora-step1000.safetensors', step_number: 1000, has_samples: false },
    { filename: 'lora-step2000.safetensors', step_number: 2000, has_samples: false },
  ],
}

const allTrainingRuns = [runEmpty, runWithSamples, runRunning]
const allTrainingRunsWithLora = [runEmpty, runWithSamples, runRunning, runLora]

// Helper validation results matching each training run's checkpoints.
// The checkpoint picker now uses validation results (not raw training run checkpoints),
// so tests that interact with the checkpoint list must provide matching validation data.
const validationForRunWithSamples = {
  checkpoints: [
    { checkpoint: 'chk-a.safetensors', expected: 1, verified: 1, missing: 0 },
    { checkpoint: 'chk-b.safetensors', expected: 1, verified: 0, missing: 1 },
    { checkpoint: 'chk-c.safetensors', expected: 1, verified: 1, missing: 0 },
  ],
  expected_per_checkpoint: 1,
  total_expected: 3,
  total_verified: 2,
  total_actual: 2,
  total_missing: 1,
}

const validationForRunEmpty = {
  checkpoints: [
    { checkpoint: 'checkpoint1.safetensors', expected: 0, verified: 0, missing: 0 },
    { checkpoint: 'checkpoint2.safetensors', expected: 0, verified: 0, missing: 0 },
  ],
  expected_per_checkpoint: 0,
  total_expected: 0,
  total_verified: 0,
  total_actual: 0,
  total_missing: 0,
}

// Study availability data indicating runWithSamples (id=2) has existing samples
// for both presets. Used to make selectedStudyHasSamples return true for these studies.
const studyAvailabilityWithSamples = [
  {
    study_id: 'preset-1',
    study_name: 'Quick Test',
    has_samples: true,
    sample_status: 'partial',
    checkpoints_with_samples: 2,
    total_checkpoints: 3,
  },
  {
    study_id: 'preset-2',
    study_name: 'Full Test',
    has_samples: true,
    sample_status: 'partial',
    checkpoints_with_samples: 1,
    total_checkpoints: 3,
  },
]

// enableAutoUnmount is configured globally in vitest.setup.ts

describe('JobLaunchDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRuns)
    mockListSampleJobs.mockResolvedValue([runningJob])
    mockListWorkflows.mockResolvedValue(sampleWorkflows)
    mockListStudies.mockResolvedValue(sampleStudies)
    mockGetComfyUIModels.mockImplementation((type: string) => {
      if (type === 'vae') return Promise.resolve({ models: vaeModels })
      if (type === 'clip') return Promise.resolve({ models: clipModels })
      return Promise.resolve({ models: [] })
    })
    // Default: no base models available
    mockGetBaseModels.mockResolvedValue({ models: [] })
    // Default: no checkpoint metadata (empty ss_* fields)
    mockGetCheckpointMetadata.mockResolvedValue({ metadata: {} })
    // Default: no study availability data (tests that need it will override)
    mockGetStudyAvailability.mockResolvedValue([])
    // S-153: default a generous study item limit so existing tests are unaffected
    mockGetConfig.mockResolvedValue({ max_study_items: 50000 })
    // Default: validation returns empty result (no samples)
    mockValidateTrainingRun.mockResolvedValue({
      checkpoints: [],
      expected_per_checkpoint: 0,
      total_expected: 0,
      total_verified: 0,
      total_actual: 0,
      total_missing: 0,
    })
  })

  it('renders a modal with title "Generate Samples"', async () => {
    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    const modal = wrapper.findComponent(NModal)
    expect(modal.exists()).toBe(true)
    expect(modal.props('title')).toBe('Generate Samples')
  })

  it('fetches training runs, jobs, and studies on mount', async () => {
    mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    expect(mockGetCheckpointTrainingRuns).toHaveBeenCalledTimes(1)
    expect(mockListSampleJobs).toHaveBeenCalledTimes(1)
    expect(mockListStudies).toHaveBeenCalled()
  })

  // B-142: The manual refresh button must force a backend filesystem rescan so
  // newly added .safetensors files on NFS mounts appear without a container restart.
  describe('refresh button force-refresh flag (B-142)', () => {
    // AC2: Automatic/background fetches (mount, dialog open) use the cached path
    // (getCheckpointTrainingRuns(false)) to avoid unnecessary disk I/O.
    it('fetches without force-refresh on mount', async () => {
      mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      expect(mockGetCheckpointTrainingRuns).toHaveBeenCalledWith(false)
    })

    // AC2 + AC3: Clicking the refresh button passes the force-refresh flag so the
    // backend rescans checkpoint/LoRA directories from disk (bypassing FSState cache).
    it('passes force-refresh=true when the refresh button is clicked', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()
      mockGetCheckpointTrainingRuns.mockClear()

      await wrapper.find('[data-testid="refresh-training-run-button"]').trigger('click')
      await flushPromises()

      expect(mockGetCheckpointTrainingRuns).toHaveBeenCalledTimes(1)
      expect(mockGetCheckpointTrainingRuns).toHaveBeenCalledWith(true)
    })
  })

  it('starts with no training run pre-selected', async () => {
    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
    expect(runSelect.props('value')).toBeNull()
  })

  describe('training run filter (show all / show empty)', () => {
    it('"Show all" checkbox is checked by default', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const checkbox = wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox)
      expect(checkbox.props('checked')).toBe(true)
    })

    it('shows all runs by default (show all is checked)', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const options = runSelect.props('options') as Array<{ label: string; value: number }>
      // All three runs are visible when showAllRuns is true (the default)
      expect(options).toHaveLength(3)
    })

    it('shows only empty runs when "show all" checkbox is unchecked', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const checkbox = wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox)
      checkbox.vm.$emit('update:checked', false)
      await nextTick()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const options = runSelect.props('options') as Array<{ label: string; value: number }>
      // runEmpty (id=1) is gray (no samples, no jobs) — should appear
      // runWithSamples (id=2) is green (has_samples) — hidden when showAllRuns=false
      // runRunning (id=3) has a running job — hidden when showAllRuns=false
      expect(options).toHaveLength(1)
      expect(options[0].value).toBe('run-1')
    })
  })

  describe('status bead rendering via renderLabel', () => {
    it('sets the renderLabel prop on the training run select', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      expect(typeof runSelect.props('renderLabel')).toBe('function')
    })

    it('training run options carry _dualBead metadata for bead rendering', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Show all runs to get all three options
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      const options = runSelect.props('options') as Array<{ label: string; value: string; _dualBead: DualBead }>

      // runEmpty (id=1): no samples, no jobs → both beads null
      const emptyOpt = options.find(o => o.value === 'run-1')
      expect(emptyOpt?._dualBead.activity).toBeNull()
      expect(emptyOpt?._dualBead.problem).toBeNull()

      // runRunning (id=3): has a running job → activity=blue
      const runningOpt = options.find(o => o.value === 'run-3')
      expect(runningOpt?._dualBead.activity).toBe('blue')
    })

    // AC: queued path — a training run with a pending job shows activity=blue (queued state)
    it('training run with pending job carries _dualBead activity=blue (queued path)', async () => {
      // AC: Test covers the queued path (pending job) in bead status logic
      mockListSampleJobs.mockResolvedValue([pendingJob])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Show all runs to get all options
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      const options = runSelect.props('options') as Array<{ label: string; value: string; _dualBead: DualBead }>

      // runEmpty (id=1) has a pending job → queued state → activity=blue
      const queuedOpt = options.find(o => o.value === 'run-1')
      expect(queuedOpt?._dualBead.activity).toBe('blue')
      expect(queuedOpt?._dualBead.problem).toBeNull()
    })

    it('renderLabel function returns a VNode with activity bead and label text', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderLabel = runSelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      // Pass a _dualBead with activity=blue (running) and no problem
      const vnode = renderLabel({
        label: 'my-run',
        value: 99,
        _dualBead: { activity: 'blue', problem: null },
      })

      // The returned VNode should be a div containing: activity bead + label span (2 children)
      expect(vnode).toBeTruthy()
      const children = (vnode as { children?: unknown[] }).children
      expect(Array.isArray(children)).toBe(true)
      expect((children as unknown[]).length).toBe(2)
    })

    it('renderLabel function returns only label text when no beads are active', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderLabel = runSelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      // Pass a _dualBead with both null (no beads)
      const vnode = renderLabel({
        label: 'empty-run',
        value: 99,
        _dualBead: { activity: null, problem: null },
      })

      // The returned VNode should contain only the label span (1 child)
      expect(vnode).toBeTruthy()
      const children = (vnode as { children?: unknown[] }).children
      expect(Array.isArray(children)).toBe(true)
      expect((children as unknown[]).length).toBe(1)
    })

    it('renderLabel function renders both beads when both are active', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderLabel = runSelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      // activity=blue (running) + problem=red (failed)
      const vnode = renderLabel({
        label: 'troubled-run',
        value: 99,
        _dualBead: { activity: 'blue', problem: 'red' },
      })

      // The returned VNode should contain: activity bead + problem bead + label span (3 children)
      expect(vnode).toBeTruthy()
      const children = (vnode as { children?: unknown[] }).children
      expect(Array.isArray(children)).toBe(true)
      expect((children as unknown[]).length).toBe(3)
    })
  })

  describe('status bead rendering via renderTag (closed/collapsed state)', () => {
    // AC: Bead status indicators are visible on closed/collapsed Training Run selector
    it('sets the renderTag prop on the training run select', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      expect(typeof runSelect.props('renderTag')).toBe('function')
    })

    // AC: Bead status indicators are visible on closed/collapsed Study selector
    it('sets the renderTag prop on the study select', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(typeof studySelect.props('renderTag')).toBe('function')
    })

    // AC: Unit tests for bead rendering in closed selector state — training run with activity bead
    it.each([
      { activity: 'blue', problem: null, expectedChildren: 2, desc: 'activity=blue renders bead + label' },
      { activity: 'green', problem: null, expectedChildren: 2, desc: 'activity=green renders bead + label' },
      { activity: null, problem: 'red', expectedChildren: 2, desc: 'problem=red renders bead + label' },
      { activity: null, problem: 'yellow', expectedChildren: 2, desc: 'problem=yellow renders bead + label' },
      { activity: 'blue', problem: 'red', expectedChildren: 3, desc: 'both beads render activity + problem + label' },
      { activity: null, problem: null, expectedChildren: 1, desc: 'no beads renders label only' },
    ])('training run renderTag: $desc', async ({ activity, problem, expectedChildren }) => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderTag = runSelect.props('renderTag') as (ctx: { option: Record<string, unknown>; handleClose: () => void }) => VNode

      const vnode = renderTag({
        option: { label: 'test-run', value: 1, _dualBead: { activity, problem } },
        handleClose: () => {},
      })

      expect(vnode).toBeTruthy()
      const children = (vnode as { children?: unknown[] }).children
      expect(Array.isArray(children)).toBe(true)
      expect((children as unknown[]).length).toBe(expectedChildren)
    })

    // AC: Unit tests for bead rendering in closed selector state — study
    it.each([
      { activity: 'blue', problem: null, expectedChildren: 2, desc: 'activity=blue renders bead + label' },
      { activity: 'green', problem: null, expectedChildren: 2, desc: 'activity=green renders bead + label' },
      { activity: null, problem: 'red', expectedChildren: 2, desc: 'problem=red renders bead + label' },
      { activity: null, problem: 'yellow', expectedChildren: 2, desc: 'problem=yellow renders bead + label' },
      { activity: 'blue', problem: 'red', expectedChildren: 3, desc: 'both beads render activity + problem + label' },
      { activity: null, problem: null, expectedChildren: 1, desc: 'no beads renders label only' },
    ])('study renderTag: $desc', async ({ activity, problem, expectedChildren }) => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderTag = studySelect.props('renderTag') as (ctx: { option: Record<string, unknown>; handleClose: () => void }) => VNode

      const vnode = renderTag({
        option: { label: 'Quick Test', value: 'preset-1', _dualBead: { activity, problem } },
        handleClose: () => {},
      })

      expect(vnode).toBeTruthy()
      const children = (vnode as { children?: unknown[] }).children
      expect(Array.isArray(children)).toBe(true)
      expect((children as unknown[]).length).toBe(expectedChildren)
    })

    // AC: B-136 inline layout — training run renderTag container must not wrap beads to a new row
    it('training run renderTag container uses flexWrap nowrap to keep beads inline with label', async () => {
      // AC: Bead status indicators are visible on closed/collapsed Training Run selector (inline, same row as label)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderTag = runSelect.props('renderTag') as (ctx: { option: Record<string, unknown>; handleClose: () => void }) => VNode

      const vnode = renderTag({
        option: { label: 'test-run', value: 1, _dualBead: { activity: 'blue', problem: 'red' } },
        handleClose: () => {},
      })

      // Container div must use flexWrap: 'nowrap' so beads stay on the same line as the label
      const containerProps = (vnode as { props?: { style?: Record<string, string> } }).props
      expect(containerProps?.style?.flexWrap).toBe('nowrap')

      // Label span (last child) must have flex: '1' so it fills remaining space without pushing beads down
      const children = (vnode as { children?: unknown[] }).children as unknown[]
      const labelSpan = children[children.length - 1] as { props?: { style?: Record<string, string> } }
      expect(labelSpan.props?.style?.flex).toBe('1')
    })

    // AC: B-136 inline layout — study renderTag container must not wrap beads to a new row
    it('study renderTag container uses flexWrap nowrap to keep beads inline with label', async () => {
      // AC: Bead status indicators are visible on closed/collapsed Study selector (inline, same row as label)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderTag = studySelect.props('renderTag') as (ctx: { option: Record<string, unknown>; handleClose: () => void }) => VNode

      const vnode = renderTag({
        option: { label: 'Quick Test', value: 'preset-1', _dualBead: { activity: 'green', problem: 'yellow' } },
        handleClose: () => {},
      })

      // Container div must use flexWrap: 'nowrap' so beads stay on the same line as the label
      const containerProps = (vnode as { props?: { style?: Record<string, string> } }).props
      expect(containerProps?.style?.flexWrap).toBe('nowrap')

      // Label span (last child) must have flex: '1' so it fills remaining space without pushing beads down
      const children = (vnode as { children?: unknown[] }).children as unknown[]
      const labelSpan = children[children.length - 1] as { props?: { style?: Record<string, string> } }
      expect(labelSpan.props?.style?.flex).toBe('1')
    })

    // AC: B-136 bead data-testid attributes in closed state distinguish from open-dropdown beads
    it('training run renderTag beads use run-tag-bead-* testids (closed state)', async () => {
      // AC: Closed-state beads use data-testid="run-tag-bead-activity" / "run-tag-bead-problem"
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderTag = runSelect.props('renderTag') as (ctx: { option: Record<string, unknown>; handleClose: () => void }) => VNode

      const vnode = renderTag({
        option: { label: 'test-run', value: 1, _dualBead: { activity: 'green', problem: 'yellow' } },
        handleClose: () => {},
      })

      const children = (vnode as { children?: unknown[] }).children as Array<{ props?: Record<string, string> }>
      // children[0] = activity bead, children[1] = problem bead, children[2] = label span
      expect(children[0].props?.['data-testid']).toBe('run-tag-bead-activity')
      expect(children[1].props?.['data-testid']).toBe('run-tag-bead-problem')
    })

    // AC: B-136 bead data-testid attributes in closed state distinguish from open-dropdown beads
    it('study renderTag beads use study-tag-bead-* testids (closed state)', async () => {
      // AC: Closed-state beads use data-testid="study-tag-bead-activity" / "study-tag-bead-problem"
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderTag = studySelect.props('renderTag') as (ctx: { option: Record<string, unknown>; handleClose: () => void }) => VNode

      const vnode = renderTag({
        option: { label: 'Quick Test', value: 'preset-1', _dualBead: { activity: 'blue', problem: 'red' } },
        handleClose: () => {},
      })

      const children = (vnode as { children?: unknown[] }).children as Array<{ props?: Record<string, string> }>
      expect(children[0].props?.['data-testid']).toBe('study-tag-bead-activity')
      expect(children[1].props?.['data-testid']).toBe('study-tag-bead-problem')
    })
  })

  it('populates study select with all studies', async () => {
    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    const studySelect = wrapper.find('[data-testid="study-select"]')
    const select = studySelect.findComponent(NSelect)
    const options = select.props('options') as Array<{ label: string; value: string }>
    expect(options).toHaveLength(2)
    expect(options.map(o => o.label)).toEqual(['Quick Test', 'Full Test'])
  })

  it('displays confirmation summary with N/A when no training run selected', async () => {
    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    const summary = wrapper.find('[data-testid="job-summary"]')
    expect(summary.text()).toContain('Training Run: N/A')
  })

  it('displays confirmation summary with correct values when run and study selected', async () => {
    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    // Show all runs and select the empty run
    wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
    await nextTick()

    wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
    await nextTick()

    wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-2')
    await nextTick()

    const summary = wrapper.find('[data-testid="job-summary"]')
    expect(summary.text()).toContain('Training Run: qwen/psai4rt-v0.3.0')
    expect(summary.text()).toContain('Checkpoints: 5')
    expect(summary.text()).toContain('Images per checkpoint: 48')
    expect(summary.text()).toContain('Total images: 240')
  })

  it('disables submit button when required fields are missing', async () => {
    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    const buttons = wrapper.findAllComponents(NButton)
    const submitButton = buttons.find(b => b.text() === 'Generate Samples' || b.text() === 'Regenerate Samples')
    expect(submitButton).toBeDefined()
    expect(submitButton!.props('disabled')).toBe(true)
  })

  it('enables submit button when training run and study are selected', async () => {
    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
    await nextTick()

    wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
    await nextTick()

    const buttons = wrapper.findAllComponents(NButton)
    const submitButton = buttons.find(b => b.text() === 'Generate Samples')
    expect(submitButton!.props('disabled')).toBe(false)
  })

  // S-153: Cap study total work items at the configured limit (frontend validation).
  describe('max study items limit (S-153)', () => {
    // AC4: dialog blocks launch and renders the limit message when total exceeds
    // the limit fetched from the backend.
    it('blocks launch and shows the limit message when total exceeds the fetched limit', async () => {
      // runEmpty (id=1) has 5 checkpoints; preset-2 has 48 images/checkpoint → total 240.
      mockGetConfig.mockResolvedValue({ max_study_items: 100 })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-2')
      await nextTick()

      // The over-limit message is rendered with the computed total and the limit.
      const limitError = wrapper.find('[data-testid="item-limit-error"]')
      expect(limitError.exists()).toBe(true)
      expect(limitError.text()).toContain('240')
      expect(limitError.text()).toContain('100')

      // The launch button is disabled.
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Generate Samples')
      expect(submitButton!.props('disabled')).toBe(true)
    })

    // AC4: dialog allows launch (and hides the message) when total is at or under the limit.
    it('allows launch and hides the message when total is exactly at the limit', async () => {
      // total = 5 × 48 = 240; limit set to exactly 240.
      mockGetConfig.mockResolvedValue({ max_study_items: 240 })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-2')
      await nextTick()

      expect(wrapper.find('[data-testid="item-limit-error"]').exists()).toBe(false)

      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Generate Samples')
      expect(submitButton!.props('disabled')).toBe(false)
    })

    it('allows launch when total is under the limit', async () => {
      // total = 5 × 48 = 240; generous limit.
      mockGetConfig.mockResolvedValue({ max_study_items: 50000 })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-2')
      await nextTick()

      expect(wrapper.find('[data-testid="item-limit-error"]').exists()).toBe(false)

      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Generate Samples')
      expect(submitButton!.props('disabled')).toBe(false)
    })
  })

  it('creates sample job with correct payload for an empty training run', async () => {
    const mockJob: SampleJob = {
      id: 'job-1',
      training_run_name: 'qwen/psai4rt-v0.3.0',
      study_id: 'preset-1', study_name: 'Quick Test',
      workflow_name: 'qwen-image.json',
      vae: 'ae.safetensors',
      clip: 'clip_l.safetensors',
      status: 'running',
      total_items: 5,
      completed_items: 0,
      failed_items: 0,
      pending_items: 5,
      checkpoint_filenames: [],
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    }
    mockCreateSampleJob.mockResolvedValue(mockJob)

    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    // Select empty run and study (workflow/VAE/CLIP now come from the study definition)
    wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
    wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
    await nextTick()

    const buttons = wrapper.findAllComponents(NButton)
    const submitButton = buttons.find(b => b.text() === 'Generate Samples')
    await submitButton!.trigger('click')
    await flushPromises()

    expect(mockCreateSampleJob).toHaveBeenCalledWith({
      training_run_name: 'qwen/psai4rt-v0.3.0',
      study_id: 'preset-1',
    })
  })

  it('emits success event and closes on successful submission', async () => {
    mockCreateSampleJob.mockResolvedValue({
      id: 'job-1',
      training_run_name: 'qwen/psai4rt-v0.3.0',
      study_id: 'preset-1', study_name: 'Quick Test',
      workflow_name: 'qwen-image.json',
      status: 'running',
      total_items: 5,
      completed_items: 0,
      failed_items: 0,
      pending_items: 5,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    })

    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
    wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
    await nextTick()

    const buttons = wrapper.findAllComponents(NButton)
    const submitButton = buttons.find(b => b.text() === 'Generate Samples')
    await submitButton!.trigger('click')
    await flushPromises()

    expect(wrapper.emitted('success')).toBeDefined()
    expect(wrapper.emitted('update:show')).toBeDefined()
  })

  it('displays error message on submission failure', async () => {
    mockCreateSampleJob.mockRejectedValue({ code: 'NETWORK_ERROR', message: 'Failed to create job' })

    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
    wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
    await nextTick()

    const buttons = wrapper.findAllComponents(NButton)
    const submitButton = buttons.find(b => b.text() === 'Generate Samples')
    await submitButton!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Failed to create job')
    // B-141: Verify the error alert has the data-testid for E2E targeting
    expect(wrapper.find('[data-testid="job-launch-error"]').exists()).toBe(true)
  })

  // S-161: launching a job while ComfyUI is offline no longer fails with a path
  // matching error — the backend queues the job as pending and returns it, so the
  // dialog succeeds and closes without surfacing an error.
  it('succeeds and shows no error when ComfyUI is offline (job queued pending)', async () => {
    mockCreateSampleJob.mockResolvedValue({
      id: 'job-1',
      training_run_name: 'qwen/psai4rt-v0.3.0',
      study_id: 'preset-1', study_name: 'Quick Test',
      workflow_name: 'qwen-image.json',
      status: 'pending',
      total_items: 16,
      completed_items: 0,
      failed_items: 0,
      pending_items: 16,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    })

    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
    wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
    await nextTick()

    const buttons = wrapper.findAllComponents(NButton)
    const submitButton = buttons.find(b => b.text() === 'Generate Samples')
    await submitButton!.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="job-launch-error"]').exists()).toBe(false)
    expect(wrapper.emitted('success')).toBeDefined()
    expect(wrapper.emitted('update:show')).toBeDefined()
  })

  it('renders a "Manage Studies" button next to the study selector', async () => {
    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    const manageButton = wrapper.find('[data-testid="manage-studies-button"]')
    expect(manageButton.exists()).toBe(true)
    expect(manageButton.text()).toBe('Manage Studies')
  })

  it('opens the study editor modal when "Manage Studies" is clicked', async () => {
    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    // The study editor modal should be hidden initially
    const modals = wrapper.findAllComponents(NModal)
    const editorModal = modals.find(m => m.props('title') === 'Manage Studies')
    expect(editorModal).toBeDefined()
    expect(editorModal!.props('show')).toBe(false)

    // Click "Manage Studies"
    await wrapper.find('[data-testid="manage-studies-button"]').trigger('click')
    await nextTick()

    const updatedModals = wrapper.findAllComponents(NModal)
    const openedEditorModal = updatedModals.find(m => m.props('title') === 'Manage Studies')
    expect(openedEditorModal!.props('show')).toBe(true)
  })

  it('refreshes study list and auto-selects study when study-saved is emitted from editor', async () => {
    const newStudy: Study = {
      id: 'preset-new',
      name: 'Newly Created',
      prompt_prefix: '',
      prompts: [{ name: 'test', text: 'a test' }],
      negative_prompt: '',
      steps: [20],
      cfgs: [7.0],
      sampler_scheduler_pairs: [{ sampler: 'euler', scheduler: 'normal' }],
      seeds: [42],
      resolutions: [{ width: 1024, height: 1024 }],
      workflow_template: '',
      vaes: [],
      text_encoders: [],
      shifts: [],
      lora_strength_pairs: [{ strength_model: 1.0, strength_clip: 1.0 }],
      images_per_checkpoint: 1,
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    }

    const updatedStudies = [...sampleStudies, newStudy]
    mockListStudies
      .mockResolvedValueOnce(sampleStudies)  // initial dialog load
      .mockResolvedValueOnce(sampleStudies)  // StudyEditor own mount load
      .mockResolvedValueOnce(updatedStudies) // dialog refresh after study-saved

    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
    expect((studySelect.props('options') as Array<{ label: string; value: string }>)).toHaveLength(2)

    await wrapper.find('[data-testid="manage-studies-button"]').trigger('click')
    await flushPromises()

    const editor = wrapper.findComponent(StudyEditor)
    await editor.vm.$emit('study-saved', newStudy)
    await flushPromises()

    const refreshedOptions = studySelect.props('options') as Array<{ label: string; value: string }>
    expect(refreshedOptions).toHaveLength(3)
    expect(refreshedOptions[2].label).toBe('Newly Created')
    expect(studySelect.props('value')).toBe('preset-new')
  })

  it('clears selected study when study-deleted is emitted for the selected study', async () => {
    const wrapper = mount(JobLaunchDialog, {
      props: { show: true },
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
    studySelect.vm.$emit('update:value', 'preset-1')
    await nextTick()

    await wrapper.find('[data-testid="manage-studies-button"]').trigger('click')
    await nextTick()

    const studiesWithoutFirst = sampleStudies.filter(p => p.id !== 'preset-1')
    mockListStudies.mockResolvedValueOnce(studiesWithoutFirst)

    const editor = wrapper.findComponent(StudyEditor)
    await editor.vm.$emit('study-deleted', 'preset-1')
    await flushPromises()

    expect(studySelect.props('value')).toBeNull()

    const refreshedOptions = studySelect.props('options') as Array<{ label: string; value: string }>
    expect(refreshedOptions).toHaveLength(1)
    expect(refreshedOptions[0].label).toBe('Full Test')
  })

  describe('study selection sync between parent and sub-dialog', () => {
    // AC: When opening the sub-dialog, the currently selected study in the parent is pre-selected.
    it('passes the currently selected study ID as initialStudyId to StudyEditor', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select a study in the parent dialog
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await nextTick()

      // Open the manage studies sub-dialog
      await wrapper.find('[data-testid="manage-studies-button"]').trigger('click')
      await nextTick()

      // The StudyEditor should receive the currently selected study ID
      const editor = wrapper.findComponent(StudyEditor)
      expect(editor.props('initialStudyId')).toBe('preset-1')
    })

    // AC: If no study is selected in the parent, StudyEditor receives null.
    it('passes null as initialStudyId when no study is selected in the parent', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Do not select any study — open the editor directly
      await wrapper.find('[data-testid="manage-studies-button"]').trigger('click')
      await nextTick()

      const editor = wrapper.findComponent(StudyEditor)
      expect(editor.props('initialStudyId')).toBeNull()
    })

    // AC: initialStudyId updates when the parent's selected study changes before opening.
    it('passes the updated study ID when a different study is selected before opening', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select preset-1 first, then change to preset-2
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-2')
      await nextTick()

      // Open the editor — should reflect the latest selection
      await wrapper.find('[data-testid="manage-studies-button"]').trigger('click')
      await nextTick()

      const editor = wrapper.findComponent(StudyEditor)
      expect(editor.props('initialStudyId')).toBe('preset-2')
    })

    // AC: After saving a study in the sub-dialog, parent dropdown reflects the change.
    it('reflects new study in parent dropdown after study-saved from sub-dialog', async () => {
      const newStudy: Study = {
        id: 'preset-new',
        name: 'Synced Preset',
        prompt_prefix: '',
        prompts: [{ name: 'test', text: 'a test' }],
        negative_prompt: '',
        steps: [20],
        cfgs: [7.0],
        sampler_scheduler_pairs: [{ sampler: 'euler', scheduler: 'normal' }],
        seeds: [42],
        resolutions: [{ width: 1024, height: 1024 }],
        workflow_template: '',
        vaes: [],
        text_encoders: [],
        shifts: [],
        lora_strength_pairs: [{ strength_model: 1.0, strength_clip: 1.0 }],
        images_per_checkpoint: 1,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      }

      const updatedStudies = [...sampleStudies, newStudy]
      mockListStudies
        .mockResolvedValueOnce(sampleStudies)  // initial dialog load
        .mockResolvedValueOnce(sampleStudies)  // StudyEditor own mount load
        .mockResolvedValueOnce(updatedStudies) // dialog refresh after study-saved

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      await wrapper.find('[data-testid="manage-studies-button"]').trigger('click')
      await flushPromises()

      // Simulate the sub-dialog saving a new study
      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-saved', newStudy)
      await flushPromises()

      // Parent study dropdown should now contain the new study and have it selected
      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const options = studySelect.props('options') as Array<{ label: string; value: string }>
      expect(options.some(o => o.label === 'Synced Preset')).toBe(true)
      expect(studySelect.props('value')).toBe('preset-new')
    })
  })

  describe('checkpoint picker for regeneration', () => {
    beforeEach(() => {
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)
    })

    it('does not show checkpoint picker when empty run is selected', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()

      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(false)
    })

    it('shows checkpoint picker when run with samples is selected and study is chosen', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Show all to see runs with samples
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()

      // AC1: Checkpoint picker requires a study to be selected
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(false)

      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await nextTick()

      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)
    })

    it('shows "Select All" and "Deselect All" controls in checkpoint picker', async () => {
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      expect(wrapper.find('[data-testid="select-all-checkpoints"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="deselect-all-checkpoints"]').exists()).toBe(true)
    })
  })

  describe('payload for regeneration', () => {
    beforeEach(() => {
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)
    })

    // S-115: clearExisting now defaults to false (smart defaults based on validation).
    // When validation returns an empty/complete result (default mock), clearExisting stays false.
    it('sends clear_existing=false by default when a run with complete/empty samples is selected', async () => {
      mockCreateSampleJob.mockResolvedValue({
        id: 'job-2',
        training_run_name: 'qwen/psai4rt-v0.4.0',
        study_id: 'preset-1', study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        status: 'pending',
        total_items: 3,
        completed_items: 0,
        failed_items: 0,
        pending_items: 3,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await flushPromises()

      const call = mockCreateSampleJob.mock.calls[0][0]
      // S-115: clearExisting defaults to false (not auto-set for complete/empty sets)
      expect(call.clear_existing).toBe(false)
      expect(call.training_run_name).toBe('qwen/psai4rt-v0.4.0')
      // All checkpoints are auto-selected when run has samples
      expect(call.checkpoint_filenames).toEqual(['chk-a.safetensors', 'chk-b.safetensors', 'chk-c.safetensors'])
    })

    it('shows "Regenerate Samples" button text when run has samples for the selected study', async () => {
      // AC: Button shows "Regenerate Samples" when the selected study has existing samples
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      // Select a study that has samples (availability mock returns partial for preset-1)
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      const buttons = wrapper.findAllComponents(NButton)
      const regenerateButton = buttons.find(b => b.text() === 'Regenerate Samples')
      expect(regenerateButton).toBeDefined()
    })

    it('shows "Generate Samples" button text when run has no samples', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()

      const buttons = wrapper.findAllComponents(NButton)
      const generateButton = buttons.find(b => b.text() === 'Generate Samples')
      expect(generateButton).toBeDefined()
    })

    // AC: B-125 — button label is study-scoped, not run-scoped.
    // A run that has samples for study B should still show "Generate Samples" when study A (no samples) is selected.
    it('shows "Generate Samples" when selected study has no samples even if run has samples for another study', async () => {
      // Run 2 has samples for preset-2 only; preset-1 has no samples for this run
      mockGetStudyAvailability.mockResolvedValue([
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: false,
          sample_status: 'none',
          checkpoints_with_samples: 0,
          total_checkpoints: 3,
        },
        {
          study_id: 'preset-2',
          study_name: 'Full Test',
          has_samples: true,
          sample_status: 'complete',
          checkpoints_with_samples: 3,
          total_checkpoints: 3,
        },
      ])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select the run with samples (runWithSamples, id=2, has_samples=true)
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()

      // Select preset-1 which has NO samples for this run
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // AC: Button should show "Generate Samples" because preset-1 has no samples
      const buttons = wrapper.findAllComponents(NButton)
      const generateButton = buttons.find(b => b.text() === 'Generate Samples')
      expect(generateButton).toBeDefined()
      const regenerateButton = buttons.find(b => b.text() === 'Regenerate Samples')
      expect(regenerateButton).toBeUndefined()
    })

    // AC: B-125 — switching to a study with samples shows "Regenerate Samples"
    it('shows "Regenerate Samples" when switching to a study that has samples', async () => {
      // preset-1 has no samples; preset-2 has samples
      mockGetStudyAvailability.mockResolvedValue([
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: false,
          sample_status: 'none',
          checkpoints_with_samples: 0,
          total_checkpoints: 3,
        },
        {
          study_id: 'preset-2',
          study_name: 'Full Test',
          has_samples: true,
          sample_status: 'partial',
          checkpoints_with_samples: 2,
          total_checkpoints: 3,
        },
      ])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()

      // First select preset-1 (no samples) — should show "Generate Samples"
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      let buttons = wrapper.findAllComponents(NButton)
      expect(buttons.find(b => b.text() === 'Generate Samples')).toBeDefined()
      expect(buttons.find(b => b.text() === 'Regenerate Samples')).toBeUndefined()

      // Switch to preset-2 (has samples) — should now show "Regenerate Samples"
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-2')
      await flushPromises()

      buttons = wrapper.findAllComponents(NButton)
      expect(buttons.find(b => b.text() === 'Regenerate Samples')).toBeDefined()
      expect(buttons.find(b => b.text() === 'Generate Samples')).toBeUndefined()
    })
  })

  describe('localStorage persistence', () => {
    it('persists the selected study ID to localStorage', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await nextTick()

      const stored = JSON.parse(localStorage.getItem(GENERATE_INPUTS_STORAGE_KEY) ?? '{}') as GenerateInputsState
      expect(stored.lastStudyId).toBe('preset-1')
    })

    it('restores the last study on mount when it is still available', async () => {
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        lastStudyId: 'preset-2',
        byModelType: {},
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(studySelect.props('value')).toBe('preset-2')
    })
  })

  describe('failed checkpoint awareness', () => {
    const completedWithErrorsJob: SampleJob = {
      id: 'job-errors',
      training_run_name: 'qwen/psai4rt-v0.4.0',
      study_id: 'preset-1', study_name: 'Quick Test',
      workflow_name: 'qwen-image.json',
      vae: 'ae.safetensors',
      clip: 'clip_l.safetensors',
      status: 'completed_with_errors',
      total_items: 3,
      completed_items: 1,
      failed_items: 2,
      pending_items: 0,
      checkpoint_filenames: [],
      failed_item_details: [
        { checkpoint_filename: 'chk-a.safetensors', error_message: 'VRAM overflow' },
        { checkpoint_filename: 'chk-c.safetensors', error_message: 'timeout expired' },
      ],
      created_at: '2025-01-02T00:00:00Z',
      updated_at: '2025-01-02T00:00:00Z',
    }

    // AC B-127: completed_with_errors triggers red bead ('failed'), not yellow ('incomplete')
    it('shows red problem bead for training run with completed_with_errors jobs', async () => {
      mockListSampleJobs.mockResolvedValue([completedWithErrorsJob])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Show all runs to see runs with errors
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      const options = runSelect.props('options') as Array<{ label: string; value: string; _dualBead: DualBead }>
      const errorRunOpt = options.find(o => o.value === 'run-2')
      // B-127: completed_with_errors shows red (failed), not null
      expect(errorRunOpt?._dualBead.problem).toBe('red')
      expect(errorRunOpt?._dualBead.activity).toBeNull()
    })

    // AC: S-129 — When validation results arrive, pre-selection is based on completeness status.
    // chk-a and chk-c are complete (missing=0) → unchecked; chk-b is incomplete (missing=1) → checked.
    // This applies even when a checkpoint was previously failed (it may have been retried successfully).
    it('pre-selects only incomplete checkpoints (missing > 0) when completed_with_errors run is selected', async () => {
      mockListSampleJobs.mockResolvedValue([completedWithErrorsJob])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Show all runs and select run with errors
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      // Select a study so the checkpoint picker is visible (AC1)
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // AC S-129: Only incomplete checkpoints (missing > 0) are pre-selected.
      // chk-a (complete, missing=0) → unchecked even though it was previously failed
      const chkA = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      expect(chkA.props('checked')).toBe(false)

      // chk-b (incomplete, missing=1) → checked
      const chkB = wrapper.find('[data-testid="checkpoint-row-chk-b.safetensors"]').findComponent(NCheckbox)
      expect(chkB.props('checked')).toBe(true)

      // chk-c (complete, missing=0) → unchecked even though it was previously failed
      const chkC = wrapper.find('[data-testid="checkpoint-row-chk-c.safetensors"]').findComponent(NCheckbox)
      expect(chkC.props('checked')).toBe(false)
    })

    it('shows failed badge on checkpoints with errors', async () => {
      mockListSampleJobs.mockResolvedValue([completedWithErrorsJob])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      // Select a study so the checkpoint picker is visible (AC1)
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Failed checkpoints should have a 'failed' badge
      expect(wrapper.find('[data-testid="checkpoint-failed-badge-chk-a.safetensors"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="checkpoint-failed-badge-chk-c.safetensors"]').exists()).toBe(true)

      // Non-failed checkpoint should not have a failed badge
      expect(wrapper.find('[data-testid="checkpoint-failed-badge-chk-b.safetensors"]').exists()).toBe(false)
    })

    // S-115: When validation finds missing samples, smart defaults enable missingOnly (not clearExisting).
    it('auto-enables missing_only when validation finds missing samples (incomplete set)', async () => {
      mockListSampleJobs.mockResolvedValue([completedWithErrorsJob])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      // Select a study so the checkpoint picker is visible (AC1)
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // S-115 AC1: missingOnly should be checked by default when sample set is incomplete
      const missingOnlyCheckbox = wrapper.find('[data-testid="missing-only-checkbox"]').findComponent(NCheckbox)
      expect(missingOnlyCheckbox.props('checked')).toBe(true)

      // S-115 AC2: clearExisting should be unchecked (mutually exclusive with missingOnly)
      const clearExistingCheckbox = wrapper.find('[data-testid="clear-existing-checkbox"]').findComponent(NCheckbox)
      expect(clearExistingCheckbox.props('checked')).toBe(false)
    })

    it('disables submit when all checkpoints are deselected', async () => {
      mockListSampleJobs.mockResolvedValue([completedWithErrorsJob])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select the run with errors
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()

      // Fill other required fields
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Deselect all checkpoints
      wrapper.find('[data-testid="deselect-all-checkpoints"]').trigger('click')
      await nextTick()

      // Submit should be disabled
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      expect(submitButton!.props('disabled')).toBe(true)

      // Validation message should be shown
      expect(wrapper.find('[data-testid="checkpoint-validation-error"]').exists()).toBe(true)
    })

    // S-136 AC: Validation message text reads 'Select at least one checkpoint to generate'
    it('shows correct validation message text when all checkpoints are deselected', async () => {
      mockListSampleJobs.mockResolvedValue([completedWithErrorsJob])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      wrapper.find('[data-testid="deselect-all-checkpoints"]').trigger('click')
      await nextTick()

      const errorEl = wrapper.find('[data-testid="checkpoint-validation-error"]')
      expect(errorEl.exists()).toBe(true)
      // AC: Validation message text reads 'Select at least one checkpoint to generate'
      expect(errorEl.text()).toBe('Select at least one checkpoint to generate')
    })

    // S-136 AC: Validation message is styled red (field-error class)
    it('applies field-error CSS class to validation message for red styling', async () => {
      mockListSampleJobs.mockResolvedValue([completedWithErrorsJob])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      wrapper.find('[data-testid="deselect-all-checkpoints"]').trigger('click')
      await nextTick()

      const errorEl = wrapper.find('[data-testid="checkpoint-validation-error"]')
      expect(errorEl.exists()).toBe(true)
      // AC: Validation message has field-error class which applies var(--error-color) red styling
      expect(errorEl.classes()).toContain('field-error')
    })

    // S-115 + S-129: With smart defaults, incomplete sets default to missing_only=true.
    // S-129: The payload now carries only INCOMPLETE checkpoints (missing > 0), not the failed ones.
    // chk-b is incomplete (missing=1) → selected; chk-a and chk-c are complete → not selected.
    it('sends missing_only=true and incomplete checkpoint filenames in payload for incomplete set', async () => {
      mockListSampleJobs.mockResolvedValue([completedWithErrorsJob])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)
      mockCreateSampleJob.mockResolvedValue({
        id: 'job-regen',
        training_run_name: 'qwen/psai4rt-v0.4.0',
        study_id: 'preset-1', study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        status: 'pending',
        total_items: 1,
        completed_items: 0,
        failed_items: 0,
        pending_items: 1,
        created_at: '2025-01-02T00:00:00Z',
        updated_at: '2025-01-02T00:00:00Z',
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Submit — only incomplete checkpoints (chk-b) pre-selected per S-129
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await flushPromises()

      const call = mockCreateSampleJob.mock.calls[0][0]
      // S-115: Smart defaults set missingOnly=true for incomplete sets → payload carries missing_only
      expect(call.missing_only).toBe(true)
      expect(call.clear_existing).toBeUndefined()
      // AC S-129: Only incomplete checkpoint (chk-b, missing=1) is selected; complete ones are skipped
      expect(call.checkpoint_filenames).toEqual(['chk-b.safetensors'])
      expect(call.checkpoint_filenames).toHaveLength(1)
    })

    // AC S-129: Only incomplete checkpoints are pre-selected; complete ones are unchecked by default.
    // validationForRunWithSamples: chk-a (complete), chk-b (incomplete), chk-c (complete)
    it('pre-selects only incomplete checkpoints for run with samples but no failures', async () => {
      // No jobs with errors
      mockListSampleJobs.mockResolvedValue([])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      // Select a study so the checkpoint picker is visible (AC1)
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // AC S-129: Complete checkpoints (missing=0) are NOT pre-selected
      const chkA = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      expect(chkA.props('checked')).toBe(false)

      // AC S-129: Incomplete checkpoints (missing > 0) remain pre-selected
      const chkB = wrapper.find('[data-testid="checkpoint-row-chk-b.safetensors"]').findComponent(NCheckbox)
      expect(chkB.props('checked')).toBe(true)

      // AC S-129: Complete checkpoints (missing=0) are NOT pre-selected
      const chkC = wrapper.find('[data-testid="checkpoint-row-chk-c.safetensors"]').findComponent(NCheckbox)
      expect(chkC.props('checked')).toBe(false)
    })
  })

  // S-178: Enable per-checkpoint multi-select for FRESH runs (no samples yet) so the
  // user can generate for all or a subset of checkpoints. Regenerate-only controls
  // (clear existing / missing only) must stay hidden for fresh runs.
  describe('fresh-run checkpoint multi-select (S-178)', () => {
    // Fresh run: default availability is empty (beforeEach) so selectedRunHasSamples=false.
    async function selectFreshRunAndStudy(studyId = 'preset-2') {
      mockValidateTrainingRun.mockResolvedValue(validationForRunEmpty)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()
      // run-1 (runEmpty) is visible by default (showAllRuns defaults to true)
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', studyId)
      await flushPromises()
      return wrapper
    }

    // AC: fresh run shows a per-checkpoint checkbox multi-select with Select All /
    // Deselect All; Select Missing is hidden (every checkpoint is missing → identical
    // to Select All). Regenerate-only controls stay unavailable.
    it('renders per-checkpoint checkboxes with Select All/Deselect All and hides Select Missing + regenerate controls', async () => {
      const wrapper = await selectFreshRunAndStudy()

      // Per-checkpoint checkboxes are rendered (one per validation checkpoint).
      const chk1 = wrapper.find('[data-testid="checkpoint-row-checkpoint1.safetensors"]').findComponent(NCheckbox)
      const chk2 = wrapper.find('[data-testid="checkpoint-row-checkpoint2.safetensors"]').findComponent(NCheckbox)
      expect(chk1.exists()).toBe(true)
      expect(chk2.exists()).toBe(true)

      // Bulk controls present; Select Missing hidden for fresh runs.
      expect(wrapper.find('[data-testid="select-all-checkpoints"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="deselect-all-checkpoints"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="select-missing-checkpoints"]').exists()).toBe(false)

      // Regenerate-only controls remain unavailable for fresh runs.
      expect(wrapper.find('[data-testid="clear-existing-checkbox"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="missing-only-checkbox"]').exists()).toBe(false)
    })

    // AC: all checkpoints are selected by default for a fresh run.
    it('selects all checkpoints by default for a fresh run', async () => {
      const wrapper = await selectFreshRunAndStudy()

      const chk1 = wrapper.find('[data-testid="checkpoint-row-checkpoint1.safetensors"]').findComponent(NCheckbox)
      const chk2 = wrapper.find('[data-testid="checkpoint-row-checkpoint2.safetensors"]').findComponent(NCheckbox)
      expect(chk1.props('checked')).toBe(true)
      expect(chk2.props('checked')).toBe(true)
    })

    // AC: created job's checkpoint_filenames contains exactly the selected checkpoints.
    it('sends only the selected checkpoints in the create payload and updates the total count', async () => {
      mockCreateSampleJob.mockResolvedValue({
        id: 'fresh-subset',
        training_run_name: 'qwen/psai4rt-v0.3.0',
        study_id: 'preset-2', study_name: 'Full Test',
        workflow_name: 'qwen-image.json',
        status: 'pending',
        total_items: 48,
        completed_items: 0,
        failed_items: 0,
        pending_items: 48,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      })
      const wrapper = await selectFreshRunAndStudy()

      // Two checkpoints selected by default → 2 × 48 images.
      expect(wrapper.find('[data-testid="job-summary"]').text()).toContain('Total images: 96')

      // Deselect checkpoint2 → only checkpoint1 remains selected.
      wrapper.find('[data-testid="checkpoint-row-checkpoint2.safetensors"]').findComponent(NCheckbox).vm.$emit('update:checked', false)
      await nextTick()

      // Total count reflects the subset (1 × 48).
      expect(wrapper.find('[data-testid="job-summary"]').text()).toContain('Total images: 48')

      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Generate Samples')
      await submitButton!.trigger('click')
      await flushPromises()

      const call = mockCreateSampleJob.mock.calls[0][0]
      expect(call.checkpoint_filenames).toEqual(['checkpoint1.safetensors'])
      // Fresh runs never carry the regenerate-only flags.
      expect(call.clear_existing).toBeUndefined()
      expect(call.missing_only).toBeUndefined()
    })

    // AC: generating for ALL checkpoints still works as before (checkpoint_filenames omitted).
    it('omits checkpoint_filenames when all checkpoints are selected (unchanged generate-all behavior)', async () => {
      mockCreateSampleJob.mockResolvedValue({
        id: 'fresh-all',
        training_run_name: 'qwen/psai4rt-v0.3.0',
        study_id: 'preset-2', study_name: 'Full Test',
        workflow_name: 'qwen-image.json',
        status: 'pending',
        total_items: 96,
        completed_items: 0,
        failed_items: 0,
        pending_items: 96,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      })
      const wrapper = await selectFreshRunAndStudy()

      // All checkpoints selected by default — submit without changing selection.
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Generate Samples')
      await submitButton!.trigger('click')
      await flushPromises()

      const call = mockCreateSampleJob.mock.calls[0][0]
      expect(call.checkpoint_filenames).toBeUndefined()
      expect(call).toEqual({
        training_run_name: 'qwen/psai4rt-v0.3.0',
        study_id: 'preset-2',
      })
    })

    // AC: submit is blocked with a clear message when zero checkpoints are selected.
    it('blocks submit with a validation message when all checkpoints are deselected', async () => {
      const wrapper = await selectFreshRunAndStudy()

      wrapper.find('[data-testid="deselect-all-checkpoints"]').trigger('click')
      await nextTick()

      const errorEl = wrapper.find('[data-testid="checkpoint-validation-error"]')
      expect(errorEl.exists()).toBe(true)
      expect(errorEl.text()).toBe('Select at least one checkpoint to generate')

      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Generate Samples')
      expect(submitButton!.props('disabled')).toBe(true)
    })

    // AC: max_study_items limit check reflects the current selection.
    it('reacts to the max_study_items limit based on the checkpoint subset', async () => {
      // limit = 50: all-selected total (2 × 48 = 96) exceeds; subset (1 × 48 = 48) fits.
      mockGetConfig.mockResolvedValue({ max_study_items: 50 })
      const wrapper = await selectFreshRunAndStudy()

      // All selected → over limit.
      expect(wrapper.find('[data-testid="item-limit-error"]').exists()).toBe(true)
      let buttons = wrapper.findAllComponents(NButton)
      expect(buttons.find(b => b.text() === 'Generate Samples')!.props('disabled')).toBe(true)

      // Deselect one checkpoint → subset fits under the limit.
      wrapper.find('[data-testid="checkpoint-row-checkpoint2.safetensors"]').findComponent(NCheckbox).vm.$emit('update:checked', false)
      await nextTick()

      expect(wrapper.find('[data-testid="item-limit-error"]').exists()).toBe(false)
      buttons = wrapper.findAllComponents(NButton)
      expect(buttons.find(b => b.text() === 'Generate Samples')!.props('disabled')).toBe(false)
    })
  })

  // S-129: Complete checkpoints not auto-checked in validation selector
  describe('checkpoint default selection based on completion status (S-129)', () => {
    beforeEach(() => {
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)
    })

    // AC1: Complete checkpoints are unchecked by default
    // AC2: Incomplete checkpoints remain checked by default
    it('AC1+AC2: pre-selects only incomplete checkpoints; complete checkpoints are unchecked', async () => {
      mockListSampleJobs.mockResolvedValue([])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      // validationForRunWithSamples: chk-a(complete), chk-b(incomplete), chk-c(complete)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // AC1: chk-a (complete, missing=0) is unchecked by default
      const chkA = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      expect(chkA.props('checked')).toBe(false)

      // AC2: chk-b (incomplete, missing=1) is checked by default
      const chkB = wrapper.find('[data-testid="checkpoint-row-chk-b.safetensors"]').findComponent(NCheckbox)
      expect(chkB.props('checked')).toBe(true)

      // AC1: chk-c (complete, missing=0) is unchecked by default
      const chkC = wrapper.find('[data-testid="checkpoint-row-chk-c.safetensors"]').findComponent(NCheckbox)
      expect(chkC.props('checked')).toBe(false)
    })

    // AC3: User can still manually check complete checkpoints for regeneration
    it('AC3: user can manually check a complete checkpoint after defaults are applied', async () => {
      mockListSampleJobs.mockResolvedValue([])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Defaults applied: chk-a unchecked (complete), chk-b checked (incomplete), chk-c unchecked (complete)
      const chkA = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      expect(chkA.props('checked')).toBe(false)

      // AC3: Manually check chk-a (a complete checkpoint) — user override should work
      chkA.vm.$emit('update:checked', true)
      await nextTick()
      expect(chkA.props('checked')).toBe(true)

      // Other checkpoints remain unchanged
      const chkB = wrapper.find('[data-testid="checkpoint-row-chk-b.safetensors"]').findComponent(NCheckbox)
      expect(chkB.props('checked')).toBe(true)

      const chkC = wrapper.find('[data-testid="checkpoint-row-chk-c.safetensors"]').findComponent(NCheckbox)
      expect(chkC.props('checked')).toBe(false)
    })

    // Edge case: all checkpoints complete → none pre-selected by default
    it('AC4 edge case: all checkpoints complete → none pre-selected by default', async () => {
      const allCompleteValidation = {
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-b.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-c.safetensors', expected: 1, verified: 1, missing: 0 },
        ],
        expected_per_checkpoint: 1,
        total_expected: 3,
        total_verified: 3,
        total_actual: 3,
        total_missing: 0,
      }
      mockListSampleJobs.mockResolvedValue([])
      mockValidateTrainingRun.mockResolvedValue(allCompleteValidation)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // AC4 edge: all complete → none selected by default
      const chkA = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      expect(chkA.props('checked')).toBe(false)

      const chkB = wrapper.find('[data-testid="checkpoint-row-chk-b.safetensors"]').findComponent(NCheckbox)
      expect(chkB.props('checked')).toBe(false)

      const chkC = wrapper.find('[data-testid="checkpoint-row-chk-c.safetensors"]').findComponent(NCheckbox)
      expect(chkC.props('checked')).toBe(false)
    })

    // Edge case: all checkpoints incomplete → all pre-selected by default
    it('AC4 edge case: all checkpoints incomplete → all pre-selected by default', async () => {
      const allIncompleteValidation = {
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 5, verified: 0, missing: 5 },
          { checkpoint: 'chk-b.safetensors', expected: 5, verified: 2, missing: 3 },
          { checkpoint: 'chk-c.safetensors', expected: 5, verified: 1, missing: 4 },
        ],
        expected_per_checkpoint: 5,
        total_expected: 15,
        total_verified: 3,
        total_actual: 3,
        total_missing: 12,
      }
      mockListSampleJobs.mockResolvedValue([])
      mockValidateTrainingRun.mockResolvedValue(allIncompleteValidation)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // AC4 edge: all incomplete → all selected by default
      const chkA = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      expect(chkA.props('checked')).toBe(true)

      const chkB = wrapper.find('[data-testid="checkpoint-row-chk-b.safetensors"]').findComponent(NCheckbox)
      expect(chkB.props('checked')).toBe(true)

      const chkC = wrapper.find('[data-testid="checkpoint-row-chk-c.safetensors"]').findComponent(NCheckbox)
      expect(chkC.props('checked')).toBe(true)
    })
  })

  // S-115: Smart checkbox defaults based on sample set completeness
  describe('smart checkbox defaults (S-115)', () => {
    beforeEach(() => {
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)
    })

    // AC1: When validation shows an incomplete sample set (some missing), missingOnly is checked by default.
    it('AC1: checks missing-only by default when sample set is incomplete', async () => {
      // validationForRunWithSamples has total_missing=1 → hasMissingSamples=true
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // AC1: missingOnly should be checked by default for an incomplete set
      const missingOnlyCheckbox = wrapper.find('[data-testid="missing-only-checkbox"]').findComponent(NCheckbox)
      expect(missingOnlyCheckbox.props('checked')).toBe(true)
    })

    // AC2: When validation shows a complete sample set (none missing), clearExisting is unchecked by default.
    it('AC2: leaves clear-existing unchecked by default when sample set is complete', async () => {
      const completeValidation = {
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-b.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-c.safetensors', expected: 1, verified: 1, missing: 0 },
        ],
        expected_per_checkpoint: 1,
        total_expected: 3,
        total_verified: 3,
        total_actual: 3,
        total_missing: 0,
      }
      mockValidateTrainingRun.mockResolvedValue(completeValidation)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // AC2: clearExisting should remain unchecked for a complete set
      const clearExistingCheckbox = wrapper.find('[data-testid="clear-existing-checkbox"]').findComponent(NCheckbox)
      expect(clearExistingCheckbox.props('checked')).toBe(false)

      // missingOnly should also be unchecked (no missing samples)
      const missingOnlyCheckbox = wrapper.find('[data-testid="missing-only-checkbox"]').findComponent(NCheckbox)
      expect(missingOnlyCheckbox.props('checked')).toBe(false)
    })

    // AC3 (manual override): After defaults are applied, manual checkbox changes are not overridden.
    it('respects manual checkbox changes after smart defaults are applied', async () => {
      // Start with incomplete validation so missingOnly is auto-checked
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Confirm smart defaults are applied (missingOnly=true)
      const missingOnlyCheckbox = wrapper.find('[data-testid="missing-only-checkbox"]').findComponent(NCheckbox)
      expect(missingOnlyCheckbox.props('checked')).toBe(true)

      // User manually unchecks missingOnly
      missingOnlyCheckbox.vm.$emit('update:checked', false)
      await nextTick()

      // User manually checks clearExisting
      const clearExistingCheckbox = wrapper.find('[data-testid="clear-existing-checkbox"]').findComponent(NCheckbox)
      clearExistingCheckbox.vm.$emit('update:checked', true)
      await nextTick()

      // Simulate a validation refresh (e.g. via refreshTrigger) — the smart defaults
      // should NOT override the user's manual changes (validationDefaultsApplied=true)
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      await wrapper.setProps({ refreshTrigger: 1 })
      await flushPromises()

      // Manual changes should be preserved
      expect(missingOnlyCheckbox.props('checked')).toBe(false)
      expect(clearExistingCheckbox.props('checked')).toBe(true)
    })

    // Switching training run resets smart defaults so the new run gets fresh defaults.
    it('reapplies smart defaults when training run changes', async () => {
      const completeValidation = {
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-b.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-c.safetensors', expected: 1, verified: 1, missing: 0 },
        ],
        expected_per_checkpoint: 1,
        total_expected: 3,
        total_verified: 3,
        total_actual: 3,
        total_missing: 0,
      }
      // First validation: complete (clearExisting stays false, missingOnly stays false)
      // Second validation: incomplete (missingOnly should be auto-checked)
      mockValidateTrainingRun
        .mockResolvedValueOnce(completeValidation)
        .mockResolvedValueOnce(validationForRunWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      // Select run 2 + study — completeValidation fires → defaults: both unchecked
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      const missingOnlyCheckbox = wrapper.find('[data-testid="missing-only-checkbox"]').findComponent(NCheckbox)
      expect(missingOnlyCheckbox.props('checked')).toBe(false)

      // Switch to a different study to reset validationDefaultsApplied via the combined watcher
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', null)
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // After the second validation (validationForRunWithSamples) fires → defaults: missingOnly=true
      // Re-find the checkbox as the DOM re-rendered after study change
      const updatedMissingOnlyCheckbox = wrapper.find('[data-testid="missing-only-checkbox"]').findComponent(NCheckbox)
      expect(updatedMissingOnlyCheckbox.props('checked')).toBe(true)
    })
  })

  // AC2: Saving a study in the Manage Studies sub-modal auto-closes the sub-modal
  // and returns focus to the job launch dialog.
  describe('study editor auto-close on save (AC2)', () => {
    it('closes the study editor sub-modal after a study is saved', async () => {
      const savedStudy: Study = {
        id: 'preset-1',
        name: 'Quick Test Updated',
        prompt_prefix: '',
        prompts: [{ name: 'test', text: 'a photo' }],
        negative_prompt: 'bad quality',
        steps: [20],
        cfgs: [7.0],
        sampler_scheduler_pairs: [{ sampler: 'euler', scheduler: 'normal' }],
        seeds: [42],
        resolutions: [{ width: 1024, height: 1024 }],
        workflow_template: '',
        vaes: [],
        text_encoders: [],
        shifts: [],
        lora_strength_pairs: [{ strength_model: 1.0, strength_clip: 1.0 }],
        images_per_checkpoint: 1,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      }

      mockListStudies
        .mockResolvedValueOnce(sampleStudies)  // initial dialog load
        .mockResolvedValueOnce(sampleStudies)  // StudyEditor own mount load
        .mockResolvedValueOnce(sampleStudies)  // dialog refresh after study-saved

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Open the study editor
      await wrapper.find('[data-testid="manage-studies-button"]').trigger('click')
      await flushPromises()

      // Verify the editor is open
      const modals = wrapper.findAllComponents(NModal)
      const editorModal = modals.find(m => m.props('title') === 'Manage Studies')
      expect(editorModal!.props('show')).toBe(true)

      // Emit study-saved from the editor
      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-saved', savedStudy)
      await flushPromises()

      // The editor modal should be closed
      const updatedModals = wrapper.findAllComponents(NModal)
      const closedEditorModal = updatedModals.find(m => m.props('title') === 'Manage Studies')
      expect(closedEditorModal!.props('show')).toBe(false)
    })
  })

  // AC3: Dialog remembers and restores the last selected training run
  describe('training run persistence (AC3)', () => {
    it('persists the selected training run ID to localStorage', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select a training run
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()

      // Check that it's persisted
      const stored = JSON.parse(localStorage.getItem(GENERATE_INPUTS_STORAGE_KEY) ?? '{}') as GenerateInputsState
      expect(stored.lastTrainingRunId).toBe('run-1')
    })

    it('restores the last training run on mount when it is still available', async () => {
      // Pre-populate localStorage with a saved training run ID
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        lastTrainingRunId: 'run-1',
        byModelType: {},
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      expect(runSelect.props('value')).toBe('run-1')
    })

    it('does not restore training run ID when it is no longer available', async () => {
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        lastTrainingRunId: 'run-999', // Non-existent ID
        byModelType: {},
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      expect(runSelect.props('value')).toBeNull()
    })

    it('restores a non-empty run with show-all enabled (the default)', async () => {
      // runWithSamples (id='run-2') has status 'complete' — visible because showAllRuns defaults to true
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        lastTrainingRunId: 'run-2',
        byModelType: {},
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // The showAllRuns filter defaults to true so the run is visible in the dropdown
      const checkbox = wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox)
      expect(checkbox.props('checked')).toBe(true)

      // And the run should be selected
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      expect(runSelect.props('value')).toBe('run-2')
    })

    it('restores an empty run with show-all enabled (the default)', async () => {
      // runEmpty (id='run-1') has status 'empty' — visible in default filter since showAllRuns defaults to true
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        lastTrainingRunId: 'run-1',
        byModelType: {},
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // The showAllRuns filter defaults to true
      const checkbox = wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox)
      expect(checkbox.props('checked')).toBe(true)

      // And the run should be selected
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      expect(runSelect.props('value')).toBe('run-1')
    })
  })

  // S-119: Per-model-type workflow restore on training run change
  // AC1: Speculatively applied when model type is already cached
  // AC2: Non-cached path still works correctly after metadata fetch
  describe('per-model-type workflow speculative application (S-119)', () => {
    // AC1: When model type is cached, the study matching the workflow preference is
    // selected immediately without waiting for the metadata fetch to complete.
    it('speculatively selects the study from cache before metadata fetch completes', async () => {
      // AC: per-model-type workflow is speculatively applied when model type is already cached
      // Pre-populate localStorage with:
      //   - model type cache for runEmpty (id=1): 'qwen_image'
      //   - per-model-type workflow preference for 'qwen_image': 'qwen-image.json'
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        byModelType: {
          qwen_image: { vae: null, clip: null, shift: null, workflowId: 'qwen-image.json' },
        },
        modelTypeByRunId: { 'run-1': 'qwen_image' },
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      // Delay metadata fetch so we can verify speculative selection before it resolves
      let resolveMetadata!: () => void
      mockGetCheckpointMetadata.mockReturnValue(
        new Promise<{ metadata: Record<string, string> }>((resolve) => {
          resolveMetadata = () => resolve({ metadata: { ss_base_model_version: 'qwen_image' } })
        })
      )

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run 1 (runEmpty)
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      // Only flush one tick — metadata fetch is still pending
      await nextTick()

      // AC1: Study must already be selected speculatively from cache (before metadata returns)
      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(studySelect.props('value')).toBe('preset-1')

      // Resolve the metadata fetch to clean up
      resolveMetadata()
      await flushPromises()
    })

    // AC2: When model type is not cached, the study is selected after metadata fetch completes.
    it('applies per-model-type workflow after metadata fetch when model type is not cached', async () => {
      // AC: behavior is unchanged when model type is not cached (waits for metadata fetch)
      // Pre-populate with workflow preference only (no run-to-model-type cache)
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        byModelType: {
          qwen_image: { vae: null, clip: null, shift: null, workflowId: 'qwen-image.json' },
        },
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      // Metadata fetch returns 'qwen_image' model type
      mockGetCheckpointMetadata.mockResolvedValue({
        metadata: { ss_base_model_version: 'qwen_image' },
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // No study selected yet (training run not changed yet)
      expect(wrapper.find('[data-testid="study-select"]').findComponent(NSelect).props('value')).toBeNull()

      // Select training run 1 and let metadata fetch complete
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      // AC2: Study is selected after metadata fetch completed (non-cached path)
      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(studySelect.props('value')).toBe('preset-1')
    })

    it('does not override an already-selected study when applying per-model-type workflow', async () => {
      // Pre-populate with model type cache AND workflow preference, but user had preset-2 selected
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        lastStudyId: 'preset-2', // user previously selected preset-2
        byModelType: {
          qwen_image: { vae: null, clip: null, shift: null, workflowId: 'qwen-image.json' },
        },
        modelTypeByRunId: { 'run-1': 'qwen_image' },
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      mockGetCheckpointMetadata.mockResolvedValue({
        metadata: { ss_base_model_version: 'qwen_image' },
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Study is restored from lastStudyId (preset-2)
      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(studySelect.props('value')).toBe('preset-2')

      // Select training run 1 (has cached model type qwen_image → workflow qwen-image.json → preset-1)
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      // applyPerModelTypeWorkflow should NOT override because selectedStudy is already 'preset-2'
      expect(studySelect.props('value')).toBe('preset-2')
    })

    it('saves per-model-type workflow preference when study is selected with known model type', async () => {
      // AC: unit test for speculative workflow application from cache
      // Set up cached model type for run 1 so currentModelType is populated speculatively
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        byModelType: {},
        modelTypeByRunId: { 'run-1': 'qwen_image' },
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      // Delay metadata to ensure model type is set from cache before study is manually selected
      let resolveMetadata!: () => void
      mockGetCheckpointMetadata.mockReturnValue(
        new Promise<{ metadata: Record<string, string> }>((resolve) => {
          resolveMetadata = () => resolve({ metadata: { ss_base_model_version: 'qwen_image' } })
        })
      )

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run 1 (triggers speculative model type from cache)
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()

      // Manually select study preset-1 (workflow_template: 'qwen-image.json')
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await nextTick()

      // The per-model-type workflow preference should be saved
      const stored = JSON.parse(localStorage.getItem(GENERATE_INPUTS_STORAGE_KEY) ?? '{}') as GenerateInputsState
      expect(stored.byModelType?.['qwen_image']?.workflowId).toBe('qwen-image.json')

      resolveMetadata()
      await flushPromises()
    })

    it('saves the model type to the run cache after metadata fetch', async () => {
      // No prior cache
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        byModelType: {},
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      mockGetCheckpointMetadata.mockResolvedValue({
        metadata: { ss_base_model_version: 'qwen_image' },
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      // Model type should be cached after metadata fetch
      const stored = JSON.parse(localStorage.getItem(GENERATE_INPUTS_STORAGE_KEY) ?? '{}') as GenerateInputsState
      expect(stored.modelTypeByRunId?.['run-1']).toBe('qwen_image')
    })

    it('does not apply per-model-type workflow when no preference is stored', async () => {
      // Cache has model type but no workflow preference for that model type
      const state: GenerateInputsState = {
        lastWorkflowId: null,
        byModelType: {},
        modelTypeByRunId: { 'run-1': 'qwen_image' },
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      mockGetCheckpointMetadata.mockResolvedValue({
        metadata: { ss_base_model_version: 'qwen_image' },
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      // No workflow preference → study should not be auto-selected
      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(studySelect.props('value')).toBeNull()
    })
  })

  // AC4: When a job completes via WebSocket while the dialog is open,
  // training run options and status beads refresh automatically
  describe('auto-refresh on job completion (AC4)', () => {
    it('refetches training runs and jobs when refreshTrigger changes', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, refreshTrigger: 0 },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Clear mock call counts from initial mount
      mockGetCheckpointTrainingRuns.mockClear()
      mockListSampleJobs.mockClear()

      // Simulate a job completion by changing refreshTrigger
      await wrapper.setProps({ refreshTrigger: 1 })
      await flushPromises()

      // fetchTrainingRunsAndJobs should have been called again
      expect(mockGetCheckpointTrainingRuns).toHaveBeenCalledTimes(1)
      expect(mockListSampleJobs).toHaveBeenCalledTimes(1)
    })

    it('updates training run bead status after data refresh', async () => {
      // Initially, runRunning (id=3) has a running job
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, refreshTrigger: 0 },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Show all runs to see all statuses
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      // Verify initial status: runRunning (id=3) has a running job → activity=blue
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      let options = runSelect.props('options') as Array<{ value: string; _dualBead: DualBead }>
      let runningOpt = options.find(o => o.value === 'run-3')
      expect(runningOpt?._dualBead.activity).toBe('blue')

      // Now simulate job completing: mock returns no running jobs
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRuns)
      mockListSampleJobs.mockResolvedValue([]) // No active jobs anymore

      // Trigger refresh
      await wrapper.setProps({ refreshTrigger: 1 })
      await flushPromises()

      // Re-check the options — runRunning should now have no beads (no activity, no problem)
      options = runSelect.props('options') as Array<{ value: string; _dualBead: DualBead }>
      runningOpt = options.find(o => o.value === 'run-3')
      expect(runningOpt?._dualBead.activity).toBeNull()
      expect(runningOpt?._dualBead.problem).toBeNull()
    })

    // AC: S-116 UAT feedback — beads must update via refreshTrigger when job completes,
    // including re-fetching study availability so activity/problem beads reflect filesystem changes.
    it('re-fetches study availability for the selected run when refreshTrigger changes', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, refreshTrigger: 0 },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select a training run so selectedTrainingRunId is set
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-3')
      await flushPromises()

      // Clear mock call counts after selection
      mockGetStudyAvailability.mockClear()

      // Simulate a job status change by changing refreshTrigger
      await wrapper.setProps({ refreshTrigger: 1 })
      await flushPromises()

      // getStudyAvailability should be called for the selected run (id='run-3')
      // It is called once by fetchAllRunsAvailability (for all runs) and once
      // explicitly for the selected run's studyAvailability update.
      const availCalls = mockGetStudyAvailability.mock.calls
      const selectedRunCalls = availCalls.filter((c: unknown[]) => c[0] === 'run-3')
      expect(selectedRunCalls.length).toBeGreaterThanOrEqual(1)
    })

    // AC: S-116 UAT feedback — study beads reflect updated availability after job completion.
    // When a job finishes and samples are partially written, study beads should show yellow (partial).
    it('updates study bead from blue to yellow after job completion with partial samples', async () => {
      // Initially: running job for study preset-1 on runRunning → blue activity bead
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, refreshTrigger: 0 },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select the training run that has a running job
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-3')
      await flushPromises()

      // Select study to make studyOptions render
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Verify initial study bead: running job → activity=blue
      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      let studyOpts = studySelect.props('options') as Array<{ value: string; _dualBead: DualBead }>
      let preset1Opt = studyOpts.find(o => o.value === 'preset-1')
      expect(preset1Opt?._dualBead.activity).toBe('blue')

      // Now simulate job completing: no more running jobs, but partial availability
      mockListSampleJobs.mockResolvedValue([])
      mockGetStudyAvailability.mockResolvedValue([
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: true,
          sample_status: 'partial',
          checkpoints_with_samples: 1,
          total_checkpoints: 2,
        },
      ])

      // Trigger refresh
      await wrapper.setProps({ refreshTrigger: 1 })
      await flushPromises()

      // Re-check study options — should now show yellow problem bead (partial, no running jobs)
      studyOpts = studySelect.props('options') as Array<{ value: string; _dualBead: DualBead }>
      preset1Opt = studyOpts.find(o => o.value === 'preset-1')
      expect(preset1Opt?._dualBead.activity).toBeNull() // No running jobs → no blue
      expect(preset1Opt?._dualBead.problem).toBe('yellow') // Partial samples → yellow
    })
  })

  // AC5: After closing the Manage Studies modal, the study that was last edited
  // is shown as selected in the job dialog dropdown
  describe('study state persistence after editor close (AC5)', () => {
    it('selects the newly created study in the job dialog after study-saved', async () => {
      const newStudy: Study = {
        id: 'preset-new',
        name: 'Brand New Preset',
        prompt_prefix: '',
        prompts: [{ name: 'test', text: 'a test' }],
        negative_prompt: '',
        steps: [20],
        cfgs: [7.0],
        sampler_scheduler_pairs: [{ sampler: 'euler', scheduler: 'normal' }],
        seeds: [42],
        resolutions: [{ width: 1024, height: 1024 }],
        workflow_template: '',
        vaes: [],
        text_encoders: [],
        shifts: [],
        lora_strength_pairs: [{ strength_model: 1.0, strength_clip: 1.0 }],
        images_per_checkpoint: 1,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      }

      const updatedStudies = [...sampleStudies, newStudy]
      mockListStudies
        .mockResolvedValueOnce(sampleStudies)   // initial dialog load
        .mockResolvedValueOnce(sampleStudies)   // StudyEditor own mount load
        .mockResolvedValueOnce(updatedStudies)  // dialog refresh after study-saved

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Initially, no study is selected
      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(studySelect.props('value')).toBeNull()

      // Open the editor
      await wrapper.find('[data-testid="manage-studies-button"]').trigger('click')
      await flushPromises()

      // Emit study-saved from the editor
      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-saved', newStudy)
      await flushPromises()

      // AC5: The newly created study should be selected in the job dialog dropdown
      expect(studySelect.props('value')).toBe('preset-new')

      // AC2: The editor modal should be closed
      const modals = wrapper.findAllComponents(NModal)
      const editorModal = modals.find(m => m.props('title') === 'Manage Studies')
      expect(editorModal!.props('show')).toBe(false)
    })

    it('retains the updated study selection after editing an existing study', async () => {
      const updatedStudy: Study = {
        ...sampleStudies[0],
        name: 'Quick Test Updated',
      }

      mockListStudies
        .mockResolvedValueOnce(sampleStudies)  // initial dialog load
        .mockResolvedValueOnce(sampleStudies)  // StudyEditor own mount load
        .mockResolvedValueOnce([updatedStudy, sampleStudies[1]])  // dialog refresh

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select the study first
      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      studySelect.vm.$emit('update:value', 'preset-1')
      await nextTick()

      // Open the editor
      await wrapper.find('[data-testid="manage-studies-button"]').trigger('click')
      await flushPromises()

      // Save the existing study (update)
      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-saved', updatedStudy)
      await flushPromises()

      // The same study should remain selected
      expect(studySelect.props('value')).toBe('preset-1')

      // The editor should be closed
      const modals = wrapper.findAllComponents(NModal)
      const editorModal = modals.find(m => m.props('title') === 'Manage Studies')
      expect(editorModal!.props('show')).toBe(false)
    })
  })

  // AC: Clicking Regenerate opens JobLaunchDialog pre-populated with the original job's settings
  describe('regenerate pre-population (prefillJob prop)', () => {
    beforeEach(() => {
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)
    })

    const completedJob: SampleJob = {
      id: 'job-completed',
      training_run_name: 'qwen/psai4rt-v0.4.0',
      study_id: 'preset-2',
      study_name: 'Full Test',
      workflow_name: 'auraflow-image.json',
      vae: 'ae.safetensors',
      clip: 't5xxl_fp16.safetensors',
      shift: 3.0,
      status: 'completed',
      total_items: 100,
      completed_items: 100,
      failed_items: 0,
      pending_items: 0,
      checkpoint_filenames: [],
      created_at: '2025-01-02T00:00:00Z',
      updated_at: '2025-01-02T00:00:00Z',
    }

    const completedWithErrorsJob: SampleJob = {
      id: 'job-errors-prefill',
      training_run_name: 'qwen/psai4rt-v0.4.0',
      study_id: 'preset-1',
      study_name: 'Quick Test',
      workflow_name: 'qwen-image.json',
      vae: 'ae.safetensors',
      clip: 'clip_l.safetensors',
      status: 'completed_with_errors',
      total_items: 3,
      completed_items: 1,
      failed_items: 2,
      pending_items: 0,
      checkpoint_filenames: [],
      failed_item_details: [
        { checkpoint_filename: 'chk-a.safetensors', error_message: 'VRAM overflow' },
        { checkpoint_filename: 'chk-c.safetensors', error_message: 'timeout expired' },
      ],
      created_at: '2025-01-02T00:00:00Z',
      updated_at: '2025-01-02T00:00:00Z',
    }

    // AC: Dialog is pre-populated with training run from the job
    it('pre-selects the training run matching the job', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, prefillJob: completedJob },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      // runWithSamples (id='run-2') has name 'qwen/psai4rt-v0.4.0'
      expect(runSelect.props('value')).toBe('run-2')
    })

    // AC: Dialog is pre-populated with study from the job
    it('pre-selects the study from the job', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, prefillJob: completedJob },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(studySelect.props('value')).toBe('preset-2')
    })

    // AC: Expands the "show all" filter when the training run is not in the default filter
    it('expands the show-all filter for runs with samples', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, prefillJob: completedJob },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const checkbox = wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox)
      expect(checkbox.props('checked')).toBe(true)
    })

    // AC: For completed_with_errors jobs, failed checkpoints are pre-selected
    it('pre-selects only failed checkpoints for completed_with_errors jobs', async () => {
      mockListSampleJobs.mockResolvedValue([completedWithErrorsJob])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, prefillJob: completedWithErrorsJob },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // chk-a and chk-c failed, chk-b did not
      const chkA = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      expect(chkA.props('checked')).toBe(true)

      const chkB = wrapper.find('[data-testid="checkpoint-row-chk-b.safetensors"]').findComponent(NCheckbox)
      expect(chkB.props('checked')).toBe(false)

      const chkC = wrapper.find('[data-testid="checkpoint-row-chk-c.safetensors"]').findComponent(NCheckbox)
      expect(chkC.props('checked')).toBe(true)
    })

    // AC: For completed jobs, all checkpoints are pre-selected
    it('pre-selects all checkpoints for completed jobs', async () => {
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, prefillJob: completedJob },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const chkA = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      expect(chkA.props('checked')).toBe(true)

      const chkB = wrapper.find('[data-testid="checkpoint-row-chk-b.safetensors"]').findComponent(NCheckbox)
      expect(chkB.props('checked')).toBe(true)

      const chkC = wrapper.find('[data-testid="checkpoint-row-chk-c.safetensors"]').findComponent(NCheckbox)
      expect(chkC.props('checked')).toBe(true)
    })

    // AC: The regenerated job is a new job (uses standard create flow)
    it('submits a new job using the standard createSampleJob API', async () => {
      mockCreateSampleJob.mockResolvedValue({
        id: 'job-new',
        training_run_name: 'qwen/psai4rt-v0.4.0',
        study_id: 'preset-2', study_name: 'Full Test',
        workflow_name: 'auraflow-image.json',
        status: 'pending',
        total_items: 3,
        completed_items: 0,
        failed_items: 0,
        pending_items: 3,
        created_at: '2025-01-03T00:00:00Z',
        updated_at: '2025-01-03T00:00:00Z',
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, prefillJob: completedJob },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Training run and study should be pre-filled
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      expect(submitButton).toBeDefined()
      expect(submitButton!.props('disabled')).toBe(false)

      await submitButton!.trigger('click')
      await flushPromises()

      // Verify the standard createSampleJob API was called (workflow/vae/clip/shift now come from the study)
      expect(mockCreateSampleJob).toHaveBeenCalledTimes(1)
      const call = mockCreateSampleJob.mock.calls[0][0]
      expect(call.training_run_name).toBe('qwen/psai4rt-v0.4.0')
      expect(call.study_id).toBe('preset-2')
      // workflow_name, vae, clip, shift are NOT in the payload anymore (come from the study)
      expect(call.workflow_name).toBeUndefined()
      expect(call.vae).toBeUndefined()
      expect(call.clip).toBeUndefined()
    })

    // AC: Prefill skips persistence restoration (does not use localStorage values for training run / study)
    it('uses prefill values instead of localStorage persistence', async () => {
      // Set up localStorage with different values
      const state: GenerateInputsState = {
        lastWorkflowId: 'qwen-image.json',
        lastTrainingRunId: 'run-1',
        lastStudyId: 'preset-1',
        byModelType: {},
      }
      localStorage.setItem(GENERATE_INPUTS_STORAGE_KEY, JSON.stringify(state))

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true, prefillJob: completedJob },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Should use prefill values, not localStorage values
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      expect(runSelect.props('value')).toBe('run-2') // Not 'run-1' from localStorage

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(studySelect.props('value')).toBe('preset-2') // Not 'preset-1' from localStorage
    })
  })


  // S-084: Validation preview and Generate Missing Samples
  describe('validation preview (S-084)', () => {
    beforeEach(() => {
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)
    })

    it('does not fetch validation when only training run is selected (no study)', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()
      mockValidateTrainingRun.mockClear()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      expect(mockValidateTrainingRun).not.toHaveBeenCalled()
    })

    it('calls validateTrainingRun when both training run and study are selected', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [
          { checkpoint: 'checkpoint1.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'checkpoint2.safetensors', expected: 1, verified: 0, missing: 1 },
        ],
        expected_per_checkpoint: 1,
        total_expected: 2,
        total_verified: 1,
        total_actual: 1,
        total_missing: 1,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run and study
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      expect(mockValidateTrainingRun).toHaveBeenCalledWith('run-1', 'preset-1')
    })

    // AC: Validation results now appear as per-checkpoint rows with found/expected counts
    it('displays per-checkpoint validation status with sample counts', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [
          { checkpoint: 'checkpoint1.safetensors', expected: 10, verified: 8, missing: 2 },
          { checkpoint: 'checkpoint2.safetensors', expected: 10, verified: 10, missing: 0 },
        ],
        expected_per_checkpoint: 10,
        total_expected: 20,
        total_verified: 18,
        total_actual: 18,
        total_missing: 2,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Checkpoint picker section should be visible (replaces old validation-preview)
      const picker = wrapper.find('[data-testid="checkpoint-picker"]')
      expect(picker.exists()).toBe(true)

      // Validation totals summary
      const totals = wrapper.find('[data-testid="validation-totals"]')
      expect(totals.exists()).toBe(true)
      expect(totals.text()).toContain('18 / 20 samples')
      expect(totals.text()).toContain('2 missing')

      // S-116 UAT: Alert icon shown when there are missing samples
      const alertIcon = wrapper.find('[data-testid="validation-totals-alert-icon"]')
      expect(alertIcon.exists()).toBe(true)

      // Per-checkpoint validation rows with counts
      const results = wrapper.find('[data-testid="validation-results"]')
      expect(results.exists()).toBe(true)
      expect(results.text()).toContain('checkpoint1.safetensors')
      expect(results.text()).toContain('8/10')
      expect(results.text()).toContain('checkpoint2.safetensors')
      expect(results.text()).toContain('10/10')
    })

    it('does not show checkpoint picker when no training run is selected', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(false)
    })

    // AC: Warning icons shown on checkpoints with missing samples
    it('shows warning icons on checkpoints with missing samples', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [
          { checkpoint: 'checkpoint1.safetensors', expected: 10, verified: 8, missing: 2 },
        ],
        expected_per_checkpoint: 10,
        total_expected: 10,
        total_verified: 8,
        total_actual: 8,
        total_missing: 2,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // The checkpoint row should have a warning class
      const row = wrapper.find('[data-testid="checkpoint-row-checkpoint1.safetensors"]')
      expect(row.exists()).toBe(true)
      expect(row.classes()).toContain('checkpoint-row--warning')
    })

    // AC: "Select Missing" button replaces the old "Generate Missing Samples" button
    it('shows "Select Missing" button when validation finds missing samples (for runs with samples)', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-b.safetensors', expected: 1, verified: 0, missing: 1 },
          { checkpoint: 'chk-c.safetensors', expected: 1, verified: 1, missing: 0 },
        ],
        expected_per_checkpoint: 1,
        total_expected: 3,
        total_verified: 2,
        total_actual: 2,
        total_missing: 1,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select run with samples
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      expect(wrapper.find('[data-testid="select-missing-checkpoints"]').exists()).toBe(true)
    })

    // B-049: "Select Missing" button must not appear when zero samples exist (total_actual=0)
    it('does not show "Select Missing" button when total_actual is 0 even if checkpoints have missing > 0', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 2, verified: 0, missing: 2 },
          { checkpoint: 'chk-b.safetensors', expected: 2, verified: 0, missing: 2 },
          { checkpoint: 'chk-c.safetensors', expected: 2, verified: 0, missing: 2 },
        ],
        expected_per_checkpoint: 2,
        total_expected: 6,
        total_verified: 0,
        total_actual: 0,
        total_missing: 6,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select run with samples (to show checkpoint picker)
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // "Select Missing" should NOT be shown because no samples exist at all
      expect(wrapper.find('[data-testid="select-missing-checkpoints"]').exists()).toBe(false)
    })

    it('does not show "Select Missing" button when all samples are present', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-b.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-c.safetensors', expected: 1, verified: 1, missing: 0 },
        ],
        expected_per_checkpoint: 1,
        total_expected: 3,
        total_verified: 3,
        total_actual: 3,
        total_missing: 0,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      expect(wrapper.find('[data-testid="select-missing-checkpoints"]').exists()).toBe(false)
    })

    it('clicking "Select Missing" selects only incomplete checkpoints and disables clearExisting', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 48, verified: 48, missing: 0 },
          { checkpoint: 'chk-b.safetensors', expected: 48, verified: 0, missing: 48 },
          { checkpoint: 'chk-c.safetensors', expected: 48, verified: 20, missing: 28 },
        ],
        expected_per_checkpoint: 48,
        total_expected: 144,
        total_verified: 68,
        total_actual: 68,
        total_missing: 76,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run with samples (triggers checkpoint picker)
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-2')
      await flushPromises()

      // Click "Select Missing"
      await wrapper.find('[data-testid="select-missing-checkpoints"]').trigger('click')
      await nextTick()

      // Only checkpoints with missing > 0 should be selected (chk-b, chk-c)
      const chkA = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      expect(chkA.props('checked')).toBe(false)

      const chkB = wrapper.find('[data-testid="checkpoint-row-chk-b.safetensors"]').findComponent(NCheckbox)
      expect(chkB.props('checked')).toBe(true)

      const chkC = wrapper.find('[data-testid="checkpoint-row-chk-c.safetensors"]').findComponent(NCheckbox)
      expect(chkC.props('checked')).toBe(true)

      // clearExisting should be false (we want to keep existing samples and add missing ones)
      const clearExistingCheckbox = wrapper.find('[data-testid="clear-existing-checkbox"]').findComponent(NCheckbox)
      expect(clearExistingCheckbox.props('checked')).toBe(false)
    })

    it('does not show checkpoint picker when only training run is selected (no study)', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(false)
    })

    it('does not show missing count in totals when all samples are present', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [
          { checkpoint: 'checkpoint1.safetensors', expected: 10, verified: 10, missing: 0 },
        ],
        expected_per_checkpoint: 10,
        total_expected: 10,
        total_verified: 10,
        total_actual: 10,
        total_missing: 0,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      const totals = wrapper.find('[data-testid="validation-totals"]')
      expect(totals.exists()).toBe(true)
      expect(totals.text()).toContain('10 / 10 samples')
      expect(totals.text()).not.toContain('missing')

      // S-116 UAT: No alert icon when all samples are present
      const alertIcon = wrapper.find('[data-testid="validation-totals-alert-icon"]')
      expect(alertIcon.exists()).toBe(false)
    })

    it('clears checkpoint picker when training run is deselected', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [
          { checkpoint: 'checkpoint1.safetensors', expected: 1, verified: 1, missing: 0 },
        ],
        expected_per_checkpoint: 1,
        total_expected: 1,
        total_verified: 1,
        total_actual: 1,
        total_missing: 0,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run and study to trigger validation
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)

      // Deselect training run
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', null)
      await flushPromises()

      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(false)
    })

    it('clears previous validation result when training run changes and shows loading state', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [],
        expected_per_checkpoint: 0,
        total_expected: 10,
        total_verified: 10,
        total_actual: 10,
        total_missing: 0,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run and study to trigger validation
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)

      // Now the mock returns a never-resolving promise for the new validation request
      mockValidateTrainingRun.mockReturnValue(new Promise(() => {}))

      // Switch to a different training run — validationResult clears but validation re-triggers
      // since the study is still selected. The checkpoint picker shows loading state.
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await nextTick()

      // Checkpoint picker should show loading state (validating = true), not the old results
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)
      expect(wrapper.find('.validation-loading').exists()).toBe(true)
    })

    it('handles validation API error gracefully (no checkpoint picker shown)', async () => {
      mockValidateTrainingRun.mockRejectedValue({ code: 'NETWORK_ERROR', message: 'fail' })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Should not show checkpoint picker when validation fails
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(false)
    })

    it('re-triggers validation when study selection changes', async () => {
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [],
        expected_per_checkpoint: 1,
        total_expected: 1,
        total_verified: 1,
        total_actual: 1,
        total_missing: 0,
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run and first study
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await nextTick()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      expect(mockValidateTrainingRun).toHaveBeenCalledWith('run-1', 'preset-1')

      // Change study
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-2')
      await flushPromises()

      expect(mockValidateTrainingRun).toHaveBeenCalledWith('run-1', 'preset-2')
    })
  })

  describe('missing-only generation (S-084 AC4)', () => {
    beforeEach(() => {
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)
    })

    it('shows missing-only checkbox when run has samples and validation is complete', async () => {
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      expect(wrapper.find('[data-testid="missing-only-checkbox"]').exists()).toBe(true)
    })

    it('does not show missing-only checkbox for empty runs', async () => {
      mockValidateTrainingRun.mockResolvedValue(validationForRunEmpty)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      expect(wrapper.find('[data-testid="missing-only-checkbox"]').exists()).toBe(false)
    })

    it('disables clear_existing checkbox when missing-only is checked', async () => {
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Enable missing-only
      wrapper.find('[data-testid="missing-only-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      const clearExistingCheckbox = wrapper.find('[data-testid="clear-existing-checkbox"]').findComponent(NCheckbox)
      expect(clearExistingCheckbox.props('disabled')).toBe(true)
    })

    it('unchecks clear_existing when missing-only is enabled', async () => {
      // Use a complete validation result so clearExisting is not auto-unchecked by smart defaults
      const completeValidation = {
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-b.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-c.safetensors', expected: 1, verified: 1, missing: 0 },
        ],
        expected_per_checkpoint: 1,
        total_expected: 3,
        total_verified: 3,
        total_actual: 3,
        total_missing: 0,
      }
      mockValidateTrainingRun.mockResolvedValue(completeValidation)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Manually enable clear_existing to set up the test precondition
      const clearExistingCheckbox = wrapper.find('[data-testid="clear-existing-checkbox"]').findComponent(NCheckbox)
      clearExistingCheckbox.vm.$emit('update:checked', true)
      await nextTick()
      expect(clearExistingCheckbox.props('checked')).toBe(true)

      // Enable missing-only — should uncheck clear_existing
      wrapper.find('[data-testid="missing-only-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      expect(clearExistingCheckbox.props('checked')).toBe(false)
    })

    it('sends missing_only in payload when checkbox is checked', async () => {
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      mockCreateSampleJob.mockResolvedValue({
        id: 'job-missing',
        training_run_name: 'qwen/psai4rt-v0.4.0',
        study_id: 'preset-1', study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        status: 'pending',
        total_items: 2,
        completed_items: 0,
        failed_items: 0,
        pending_items: 2,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Enable missing-only
      wrapper.find('[data-testid="missing-only-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await flushPromises()

      const call = mockCreateSampleJob.mock.calls[0][0]
      expect(call.missing_only).toBe(true)
      // clear_existing should not be set when missing_only is true
      expect(call.clear_existing).toBeUndefined()
    })

    // S-115: When the sample set has no samples yet (total_actual=0), smart defaults leave
    // both missingOnly and clearExisting unchecked. This verifies missing_only is not sent
    // in the payload when it is not checked.
    // Note: For a complete set (total_actual>0, total_missing=0), the regen confirmation
    // dialog is shown — that path is tested in regen-confirmation.spec.ts.
    it('does not send missing_only when no samples exist and missing-only is unchecked', async () => {
      // Use empty validation (no samples generated yet) — hasMissingSamples=false, isCompleteValidation=false
      // This avoids both the auto-check of missingOnly AND the regen confirmation dialog.
      const emptyValidation = {
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 1, verified: 0, missing: 0 },
          { checkpoint: 'chk-b.safetensors', expected: 1, verified: 0, missing: 0 },
          { checkpoint: 'chk-c.safetensors', expected: 1, verified: 0, missing: 0 },
        ],
        expected_per_checkpoint: 1,
        total_expected: 3,
        total_verified: 0,
        total_actual: 0,
        total_missing: 0,
      }
      mockValidateTrainingRun.mockResolvedValue(emptyValidation)
      mockCreateSampleJob.mockResolvedValue({
        id: 'job-normal',
        training_run_name: 'qwen/psai4rt-v0.4.0',
        study_id: 'preset-1', study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        status: 'pending',
        total_items: 3,
        completed_items: 0,
        failed_items: 0,
        pending_items: 3,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Confirm smart defaults: missingOnly=false (no missing samples), clearExisting=false
      const missingOnlyCheckbox = wrapper.find('[data-testid="missing-only-checkbox"]').findComponent(NCheckbox)
      expect(missingOnlyCheckbox.props('checked')).toBe(false)

      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await flushPromises()

      const call = mockCreateSampleJob.mock.calls[0][0]
      expect(call.missing_only).toBeUndefined()
      // S-115: clearExisting defaults to false, so clear_existing=false in payload
      expect(call.clear_existing).toBe(false)
    })
  })

  // S-086: Study selector UX and sample availability beads
  describe('study selector and availability beads (S-086)', () => {
    // AC1: Study selection is required before showing the checkpoint picker
    it('does not show checkpoint picker when study is not selected even if run has samples', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select run with samples
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()

      // No study selected — checkpoint picker should not be visible
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(false)
    })

    // AC2: Green bead when study has complete samples for the selected training run
    it('renders correct _sampleStatus for studies with complete, partial and no samples', async () => {
      mockGetStudyAvailability.mockResolvedValue([
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: true,
          sample_status: 'complete',
        },
        {
          study_id: 'preset-2',
          study_name: 'Full Test',
          has_samples: false,
          sample_status: 'none',
        },
      ])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select a training run to trigger availability fetch
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const options = studySelect.props('options') as Array<{ label: string; value: string; _sampleStatus: string }>

      const quickTest = options.find(o => o.value === 'preset-1')
      expect(quickTest?._sampleStatus).toBe('complete')

      const fullTest = options.find(o => o.value === 'preset-2')
      expect(fullTest?._sampleStatus).toBe('none')
    })

    it('sets renderLabel on the study select for bead rendering', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(typeof studySelect.props('renderLabel')).toBe('function')
    })

    it('renderStudyLabel returns VNode with activity bead for complete status option', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      // Pass _dualBead with activity=green for complete status
      const vnode = renderLabel({
        label: 'Test Study',
        value: 'test-id',
        _sampleStatus: 'complete',
        _dualBead: { activity: 'green', problem: null },
      })

      expect(vnode).toBeTruthy()
      const children = (vnode as { children?: unknown[] }).children
      expect(Array.isArray(children)).toBe(true)
      // Complete status (activity=green): activity bead + label = 2 children
      expect((children as unknown[]).length).toBe(2)
    })

    // Study labels show just the study name (immutability model — no versioning)
    it('shows study name as label in the study selector', async () => {
      mockGetStudyAvailability.mockResolvedValue([
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: true,
          sample_status: 'complete',
        },
        {
          study_id: 'preset-2',
          study_name: 'Full Test',
          has_samples: false,
          sample_status: 'none',
        },
      ])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select a training run to trigger availability fetch
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const options = studySelect.props('options') as Array<{ label: string; value: string }>

      expect(options.find(o => o.value === 'preset-1')?.label).toBe('Quick Test')
      expect(options.find(o => o.value === 'preset-2')?.label).toBe('Full Test')
    })

    it('shows study name when no availability data exists', async () => {
      // Default mock returns empty array for availability
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const options = studySelect.props('options') as Array<{ label: string; value: string }>

      expect(options.find(o => o.value === 'preset-1')?.label).toBe('Quick Test')
      expect(options.find(o => o.value === 'preset-2')?.label).toBe('Full Test')
    })

    it('fetches study availability when a training run is selected', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      expect(mockGetStudyAvailability).toHaveBeenCalledWith('run-1')
    })

    it('clears study availability when training run is deselected', async () => {
      mockGetStudyAvailability.mockResolvedValue([
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: true,
          sample_status: 'complete',
        },
      ])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run to trigger availability fetch
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      let options = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
        .props('options') as Array<{ label: string; value: string; _sampleStatus: string }>
      expect(options.find(o => o.value === 'preset-1')?._sampleStatus).toBe('complete')

      // Deselect training run
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', null)
      await flushPromises()

      options = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
        .props('options') as Array<{ label: string; value: string; _sampleStatus: string }>
      expect(options.find(o => o.value === 'preset-1')?._sampleStatus).toBe('none')
    })

    it('handles study availability API failure gracefully', async () => {
      mockGetStudyAvailability.mockRejectedValue({ code: 'NETWORK_ERROR', message: 'fail' })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      // Should not crash — study options still display without beads
      const options = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
        .props('options') as Array<{ label: string; value: string; _sampleStatus: string }>
      expect(options).toHaveLength(2)
      expect(options[0]._sampleStatus).toBe('none')
    })
  })

  // S-088: Study dropdown status beads — green for complete, yellow for partial, none for no samples
  describe('study dropdown status beads (S-088)', () => {
    it('study options use _sampleStatus field from availability data', async () => {
      mockGetStudyAvailability.mockResolvedValue([
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: true,
          sample_status: 'complete',
        },
        {
          study_id: 'preset-2',
          study_name: 'Full Test',
          has_samples: true,
          sample_status: 'partial',
        },
      ])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const options = studySelect.props('options') as Array<{ label: string; value: string; _sampleStatus: string }>

      expect(options.find(o => o.value === 'preset-1')?._sampleStatus).toBe('complete')
      expect(options.find(o => o.value === 'preset-2')?._sampleStatus).toBe('partial')
    })

    it('renderStudyLabel renders green bead for complete status (activity=green)', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      // activity=green (complete), no problem
      const vnode = renderLabel({
        label: 'Complete Study',
        value: 's1',
        _sampleStatus: 'complete',
        _dualBead: { activity: 'green', problem: null },
      })

      // Should have 2 children: activity bead + label text
      const children = (vnode as { children?: unknown[] }).children as unknown[]
      expect(children).toHaveLength(2)

      // The first child is the green bead span
      const beadSpan = children[0] as { props?: { style?: { backgroundColor?: string } } }
      expect(beadSpan.props?.style?.backgroundColor).toBe('#18a058')
    })

    it('renderStudyLabel renders yellow bead for partial status (problem=yellow)', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      // no activity, problem=yellow (partial, no running jobs)
      const vnode = renderLabel({
        label: 'Partial Study',
        value: 's2',
        _sampleStatus: 'partial',
        _dualBead: { activity: null, problem: 'yellow' },
      })

      // Should have 2 children: problem bead + label text
      const children = (vnode as { children?: unknown[] }).children as unknown[]
      expect(children).toHaveLength(2)

      // The first child is the yellow bead span
      const beadSpan = children[0] as { props?: { style?: { backgroundColor?: string } } }
      expect(beadSpan.props?.style?.backgroundColor).toBe('#f0a020')
    })

    it('renderStudyLabel renders no bead for none status', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      // Both beads null (no samples, no jobs)
      const vnode = renderLabel({
        label: 'Empty Study',
        value: 's3',
        _sampleStatus: 'none',
        _dualBead: { activity: null, problem: null },
      })

      // Should have only 1 child: just the label text (no beads)
      const children = (vnode as { children?: unknown[] }).children as unknown[]
      expect(children).toHaveLength(1)
    })

    it('study options default to _sampleStatus none when no availability data', async () => {
      // Default mock: availability is empty
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const options = studySelect.props('options') as Array<{ label: string; value: string; _sampleStatus: string }>

      // Both studies should default to 'none' when no availability info
      for (const opt of options) {
        expect(opt._sampleStatus).toBe('none')
      }
    })

    it('beads update when training run selection changes', async () => {
      const run1Avail = [
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: true,
          sample_status: 'complete',
        },
        {
          study_id: 'preset-2',
          study_name: 'Full Test',
          has_samples: false,
          sample_status: 'none',
        },
      ]
      const run2Avail = [
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: true,
          sample_status: 'partial',
        },
        {
          study_id: 'preset-2',
          study_name: 'Full Test',
          has_samples: true,
          sample_status: 'complete',
        },
      ]
      // fetchAllRunsAvailability calls getStudyAvailability for each run on mount (3 runs),
      // then the watcher calls it again when a run is selected.
      mockGetStudyAvailability
        .mockResolvedValueOnce(run1Avail)  // bulk: run 1
        .mockResolvedValueOnce(run2Avail)  // bulk: run 2
        .mockResolvedValueOnce([])         // bulk: run 3
        .mockResolvedValueOnce(run1Avail)  // watcher: select run 1
        .mockResolvedValueOnce(run2Avail)  // watcher: select run 2

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select first training run
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      let options = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
        .props('options') as Array<{ value: string; _sampleStatus: string }>
      expect(options.find(o => o.value === 'preset-1')?._sampleStatus).toBe('complete')
      expect(options.find(o => o.value === 'preset-2')?._sampleStatus).toBe('none')

      // Switch to second training run
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()

      options = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
        .props('options') as Array<{ value: string; _sampleStatus: string }>
      expect(options.find(o => o.value === 'preset-1')?._sampleStatus).toBe('partial')
      expect(options.find(o => o.value === 'preset-2')?._sampleStatus).toBe('complete')
    })

    // S-116 UAT rework: When validation shows missing files but availability says 'complete',
    // the selected study's bead status is refined to 'partial'. This provides accurate visual
    // feedback — the green bead only shows when ALL expected files exist, not just when all
    // checkpoint directories exist. Non-selected studies retain their availability-based status.
    it('selected study bead overridden to partial when validation shows missing files', async () => {
      // Backend availability says 'complete' (directory-level check), but validation shows missing images
      mockGetStudyAvailability.mockResolvedValue([
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: true,
          sample_status: 'complete',
        },
        {
          study_id: 'preset-2',
          study_name: 'Full Test',
          has_samples: false,
          sample_status: 'none',
        },
      ])
      // Validation result shows missing samples (590/684 scenario)
      mockValidateTrainingRun.mockResolvedValue({
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 228, verified: 200, missing: 28 },
          { checkpoint: 'chk-b.safetensors', expected: 228, verified: 195, missing: 33 },
          { checkpoint: 'chk-c.safetensors', expected: 228, verified: 195, missing: 33 },
        ],
        expected_per_checkpoint: 228,
        total_expected: 684,
        total_verified: 590,
        total_actual: 590,
        total_missing: 94,
      })
      // Completed job so the training run shows as having samples
      mockListSampleJobs.mockResolvedValue([{
        id: 'job-1',
        training_run_name: 'qwen/psai4rt-v0.4.0',
        study_id: 'preset-1', study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        vae: 'ae.safetensors', clip: 'clip_l.safetensors',
        status: 'completed',
        total_items: 684, completed_items: 684, failed_items: 0, pending_items: 0,
        created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z',
      }])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select the training run
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()

      // Before study selection: availability says 'complete' (no validation yet)
      let options = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
        .props('options') as Array<{ value: string; _sampleStatus: string }>
      expect(options.find(o => o.value === 'preset-1')?._sampleStatus).toBe('complete')

      // Select the study to trigger validation
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // After validation: _sampleStatus for the selected study is refined to 'partial'
      // because validation shows missing files (total_missing=94), even though availability
      // reports 'complete' at the directory level.
      options = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
        .props('options') as Array<{ value: string; _sampleStatus: string }>
      expect(options.find(o => o.value === 'preset-1')?._sampleStatus).toBe('partial')
      // Non-selected study retains its availability-based status
      expect(options.find(o => o.value === 'preset-2')?._sampleStatus).toBe('none')
    })
  })

  // S-105: Tooltip on study bead showing checkpoint counts
  describe('study bead tooltip showing checkpoint counts (S-105)', () => {
    it('green bead title shows checkpoint count string for complete status', async () => {
      // AC: Hovering over a study bead shows a tooltip like "3/5 checkpoints have samples"
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      // Complete status: activity=green, checkpoint counts available
      const vnode = renderLabel({
        label: 'Complete Study',
        value: 's1',
        _sampleStatus: 'complete',
        _dualBead: { activity: 'green', problem: null },
        _checkpointCounts: { withSamples: 5, total: 5 },
      })

      const children = (vnode as { children?: unknown[] }).children as unknown[]
      // activity bead + label = 2 children
      expect(children).toHaveLength(2)
      // The green bead's title should reflect the counts
      const beadSpan = children[0] as { props?: { title?: string } }
      expect(beadSpan.props?.title).toBe('5/5 checkpoints have samples')
    })

    it('yellow bead title shows checkpoint count string for partial status', async () => {
      // AC: Tooltip reflects actual checkpoint counts
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      // Partial status: no activity bead, problem=yellow, checkpoint counts available
      const vnode = renderLabel({
        label: 'Partial Study',
        value: 's2',
        _sampleStatus: 'partial',
        _dualBead: { activity: null, problem: 'yellow' },
        _checkpointCounts: { withSamples: 3, total: 5 },
      })

      const children = (vnode as { children?: unknown[] }).children as unknown[]
      // yellow bead + label = 2 children
      expect(children).toHaveLength(2)
      // The yellow bead's title should reflect the counts
      const beadSpan = children[0] as { props?: { title?: string } }
      expect(beadSpan.props?.title).toBe('3/5 checkpoints have samples')
    })

    it('red bead (failed) shows checkpoint counts in title when available', async () => {
      // AC: All colored beads (blue, green, yellow, red) should show checkpoint counts
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      const vnode = renderLabel({
        label: 'Failed Study',
        value: 's3',
        _sampleStatus: 'partial',
        _dualBead: { activity: null, problem: 'red' },
        _checkpointCounts: { withSamples: 2, total: 5 },
      })

      const children = (vnode as { children?: unknown[] }).children as unknown[]
      expect(children).toHaveLength(2)
      const beadSpan = children[0] as { props?: { title?: string } }
      expect(beadSpan.props?.title).toBe('failed — 2/5 checkpoints have samples — click to view job')
    })

    it('blue bead (running) shows checkpoint counts in title when available', async () => {
      // AC: All colored beads (blue, green, yellow, red) should show checkpoint counts
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      const vnode = renderLabel({
        label: 'Running Study',
        value: 's4',
        _sampleStatus: 'partial',
        _dualBead: { activity: 'blue', problem: null },
        _checkpointCounts: { withSamples: 1, total: 5 },
      })

      const children = (vnode as { children?: unknown[] }).children as unknown[]
      expect(children).toHaveLength(2)
      const beadSpan = children[0] as { props?: { title?: string } }
      expect(beadSpan.props?.title).toBe('running — 1/5 checkpoints have samples')
    })

    it('falls back to generic titles when checkpoint counts are not available', async () => {
      // AC: When no counts available, bead still renders with fallback title
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => VNode

      // Complete status but no _checkpointCounts
      const vnodeComplete = renderLabel({
        label: 'Complete Study',
        value: 's1',
        _sampleStatus: 'complete',
        _dualBead: { activity: 'green', problem: null },
        _checkpointCounts: null,
      })
      const greenBead = ((vnodeComplete as { children?: unknown[] }).children as unknown[])[0] as { props?: { title?: string } }
      expect(greenBead.props?.title).toBe('complete')

      // Partial status but no _checkpointCounts
      const vnodePartial = renderLabel({
        label: 'Partial Study',
        value: 's2',
        _sampleStatus: 'partial',
        _dualBead: { activity: null, problem: 'yellow' },
        _checkpointCounts: null,
      })
      const yellowBead = ((vnodePartial as { children?: unknown[] }).children as unknown[])[0] as { props?: { title?: string } }
      expect(yellowBead.props?.title).toBe('incomplete')

      // Running status but no _checkpointCounts — should fall back to "running"
      const vnodeRunning = renderLabel({
        label: 'Running Study',
        value: 's4',
        _sampleStatus: 'running',
        _dualBead: { activity: 'blue', problem: null },
        _checkpointCounts: null,
      })
      const blueBead = ((vnodeRunning as { children?: unknown[] }).children as unknown[])[0] as { props?: { title?: string } }
      expect(blueBead.props?.title).toBe('running')

      // Failed status but no _checkpointCounts — should fall back to "failed — click to view job"
      const vnodeFailed = renderLabel({
        label: 'Failed Study',
        value: 's3',
        _sampleStatus: 'failed',
        _dualBead: { activity: null, problem: 'red' },
        _checkpointCounts: null,
      })
      const redBead = ((vnodeFailed as { children?: unknown[] }).children as unknown[])[0] as { props?: { title?: string } }
      expect(redBead.props?.title).toBe('failed — click to view job')
    })

    it('study options include _checkpointCounts from availability data', async () => {
      // AC: Tooltip reflects actual checkpoint counts for the selected training run
      mockGetStudyAvailability.mockResolvedValue([
        {
          study_id: 'preset-1',
          study_name: 'Quick Test',
          has_samples: true,
          sample_status: 'complete',
          checkpoints_with_samples: 5,
          total_checkpoints: 5,
        },
        {
          study_id: 'preset-2',
          study_name: 'Full Test',
          has_samples: true,
          sample_status: 'partial',
          checkpoints_with_samples: 3,
          total_checkpoints: 5,
        },
      ])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()

      type StudyOption = { value: string; _checkpointCounts: { withSamples: number; total: number } | null }
      const options = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
        .props('options') as StudyOption[]

      expect(options.find(o => o.value === 'preset-1')?._checkpointCounts).toEqual({ withSamples: 5, total: 5 })
      expect(options.find(o => o.value === 'preset-2')?._checkpointCounts).toEqual({ withSamples: 3, total: 5 })
    })

    it('study options have null _checkpointCounts when no availability data', async () => {
      // Default mock: availability is empty — counts should be null
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      type StudyOption = { value: string; _checkpointCounts: { withSamples: number; total: number } | null }
      const options = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
        .props('options') as StudyOption[]

      for (const opt of options) {
        expect(opt._checkpointCounts).toBeNull()
      }
    })
  })

  // B-062 / S-116: Training run bead shows correct color with study-scoped samples
  describe('training run bead with study-scoped samples (B-062)', () => {
    // Training run with has_samples: false (study-scoped directories not found at root level)
    // but with a completed job → should show GREEN bead (job-based green fallback)
    it('shows no green bead for completed job without studyAvailability data', async () => {
      // S-116: green only comes from availability data (all studies complete), not job status
      mockListSampleJobs.mockResolvedValue([{
        id: 'job-done',
        training_run_name: 'qwen/psai4rt-v0.3.0',
        study_id: 'preset-1', study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        vae: 'ae.safetensors', clip: 'clip_l.safetensors',
        status: 'completed',
        total_items: 10, completed_items: 10, failed_items: 0, pending_items: 0,
        created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z',
      }])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      const options = runSelect.props('options') as Array<{ label: string; value: string; _dualBead: DualBead }>
      // runEmpty (id=1) has a completed job but no availability data → no green bead
      const opt = options.find(o => o.value === 'run-1')
      expect(opt?._dualBead.activity).toBeNull()
      expect(opt?._dualBead.problem).toBeNull()
    })

    // AC B-127: completed_with_errors shows red bead regardless of availability data
    it('shows red problem bead for completed_with_errors job even without availability data', async () => {
      mockListSampleJobs.mockResolvedValue([{
        id: 'job-partial',
        training_run_name: 'qwen/psai4rt-v0.3.0',
        study_id: 'preset-1', study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        vae: 'ae.safetensors', clip: 'clip_l.safetensors',
        status: 'completed_with_errors',
        total_items: 10, completed_items: 7, failed_items: 3, pending_items: 0,
        created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z',
      }])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      const options = runSelect.props('options') as Array<{ label: string; value: string; _dualBead: DualBead }>
      // B-127: completed_with_errors shows red bead (same as failed)
      const opt = options.find(o => o.value === 'run-1')
      expect(opt?._dualBead.problem).toBe('red')
    })

    it('shows checkboxes for run with completed job even when has_samples is false', async () => {
      // Completed job for the empty run (has_samples: false, but has completed job)
      mockListSampleJobs.mockResolvedValue([{
        id: 'job-done',
        training_run_name: 'qwen/psai4rt-v0.3.0',
        study_id: 'preset-1', study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        vae: 'ae.safetensors', clip: 'clip_l.safetensors',
        status: 'completed',
        total_items: 10, completed_items: 10, failed_items: 0, pending_items: 0,
        created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z',
      }])
      // Study availability confirms preset-1 has samples for this run
      mockGetStudyAvailability.mockResolvedValue([{
        study_id: 'preset-1',
        study_name: 'Quick Test',
        has_samples: true,
        sample_status: 'complete',
        checkpoints_with_samples: 3,
        total_checkpoints: 3,
      }])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select the run with completed job (has_samples: false)
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      await flushPromises()
      // Select a study so validation triggers
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // AC: checkboxes should appear since the run has samples (from completed job)
      expect(wrapper.find('[data-testid="clear-existing-checkbox"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="missing-only-checkbox"]').exists()).toBe(true)
    })
  })

  // S-093: Confirmation dialog for regenerating a fully-validated sample set
  describe('regeneration confirmation dialog (S-093)', () => {
    beforeEach(() => {
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)
    })

    // Validation result where ALL expected samples exist (complete = no missing)
    const validationComplete = {
      checkpoints: [
        { checkpoint: 'chk-a.safetensors', expected: 1, verified: 1, missing: 0 },
        { checkpoint: 'chk-b.safetensors', expected: 1, verified: 1, missing: 0 },
        { checkpoint: 'chk-c.safetensors', expected: 1, verified: 1, missing: 0 },
      ],
      expected_per_checkpoint: 1,
      total_expected: 3,
      total_verified: 3,
      total_actual: 3,
      total_missing: 0,
    }

    // Validation result with some missing samples (incomplete)
    const validationIncomplete = {
      checkpoints: [
        { checkpoint: 'chk-a.safetensors', expected: 1, verified: 1, missing: 0 },
        { checkpoint: 'chk-b.safetensors', expected: 1, verified: 0, missing: 1 },
        { checkpoint: 'chk-c.safetensors', expected: 1, verified: 1, missing: 0 },
      ],
      expected_per_checkpoint: 1,
      total_expected: 3,
      total_verified: 2,
      total_actual: 2,
      total_missing: 1,
    }

    /** Helper to set up the dialog with a run-with-samples selected + all form fields filled.
     * S-129: For the complete-validation case, no checkpoints are pre-selected by default.
     * This helper clicks "Select All" to simulate the user manually selecting checkpoints
     * before regeneration (AC3: user can still manually check complete checkpoints).
     */
    async function mountAndFillRunWithSamples(validationResult: typeof validationComplete) {
      mockValidateTrainingRun.mockResolvedValue(validationResult)
      mockCreateSampleJob.mockResolvedValue({
        id: 'job-regen',
        training_run_name: 'qwen/psai4rt-v0.4.0',
        study_id: 'preset-1',
        study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        status: 'pending',
        total_items: 3,
        completed_items: 0,
        failed_items: 0,
        pending_items: 3,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // S-129: Complete checkpoints are unchecked by default (AC1). Click "Select All" to
      // simulate the user manually selecting all checkpoints for regeneration (AC3).
      // This is required so the submit button is enabled for the confirmation dialog tests.
      const selectAllBtn = wrapper.find('[data-testid="select-all-checkpoints"]')
      if (selectAllBtn.exists()) {
        await selectAllBtn.trigger('click')
        await nextTick()
      }

      return wrapper
    }

    // AC1: Clicking Regenerate on a validated (complete) sample set shows the confirmation dialog
    it('shows confirmation dialog when all expected samples exist (complete validation)', async () => {
      const wrapper = await mountAndFillRunWithSamples(validationComplete)

      // Confirmation dialog should be hidden initially
      const confirmDialog = wrapper.findAllComponents(NModal).find(m => m.props('title') === 'Regenerate All Samples?')
      expect(confirmDialog).toBeDefined()
      expect(confirmDialog!.props('show')).toBe(false)

      // Click "Regenerate Samples"
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await nextTick()

      // AC1: Confirmation dialog must appear
      const updatedDialog = wrapper.findAllComponents(NModal).find(m => m.props('title') === 'Regenerate All Samples?')
      expect(updatedDialog!.props('show')).toBe(true)

      // No API call made yet (dialog shown, not submitted)
      expect(mockCreateSampleJob).not.toHaveBeenCalled()
    })

    // AC2: Dialog explains that all expected samples already exist and regeneration will overwrite them
    it('shows explanation text in confirmation dialog', async () => {
      const wrapper = await mountAndFillRunWithSamples(validationComplete)

      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await nextTick()

      // AC2: Description must mention samples already exist and overwrite
      const description = wrapper.find('[data-testid="confirm-regen-description"]')
      expect(description.exists()).toBe(true)
      expect(description.text()).toContain('All expected samples already exist')
      expect(description.text()).toContain('overwrite')
    })

    // AC3: Confirm proceeds with regeneration
    it('proceeds with job creation when Confirm button is clicked', async () => {
      const wrapper = await mountAndFillRunWithSamples(validationComplete)

      // Open the confirmation dialog
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await nextTick()

      // Click the confirm button
      const confirmButton = wrapper.find('[data-testid="confirm-regen-button"]')
      await confirmButton.trigger('click')
      await flushPromises()

      // AC3: Job creation API must have been called
      expect(mockCreateSampleJob).toHaveBeenCalledTimes(1)
      const call = mockCreateSampleJob.mock.calls[0][0]
      expect(call.training_run_name).toBe('qwen/psai4rt-v0.4.0')
    })

    // AC3: Cancel aborts the operation
    it('does not create a job when Cancel button is clicked', async () => {
      const wrapper = await mountAndFillRunWithSamples(validationComplete)

      // Open the confirmation dialog
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await nextTick()

      // Click Cancel
      const cancelButton = wrapper.find('[data-testid="confirm-regen-cancel-button"]')
      await cancelButton.trigger('click')
      await nextTick()

      // AC3: No job creation
      expect(mockCreateSampleJob).not.toHaveBeenCalled()

      // Confirmation dialog should be closed
      const confirmDialog = wrapper.findAllComponents(NModal).find(m => m.props('title') === 'Regenerate All Samples?')
      expect(confirmDialog!.props('show')).toBe(false)
    })

    // AC4: No confirmation dialog when the sample set has missing samples (incomplete validation)
    it('does not show confirmation dialog when some samples are missing (incomplete validation)', async () => {
      const wrapper = await mountAndFillRunWithSamples(validationIncomplete)

      // Click "Regenerate Samples" — should proceed directly without showing dialog
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await flushPromises()

      // AC4: No confirmation dialog shown
      const confirmDialog = wrapper.findAllComponents(NModal).find(m => m.props('title') === 'Regenerate All Samples?')
      // Dialog either doesn't exist or its show prop is false
      if (confirmDialog) {
        expect(confirmDialog.props('show')).toBe(false)
      }

      // Job creation should have been called directly
      expect(mockCreateSampleJob).toHaveBeenCalledTimes(1)
    })

    // AC4: No confirmation for runs with NO samples at all (total_actual = 0)
    it('does not show confirmation dialog when no samples exist at all (total_actual = 0)', async () => {
      // Use the empty run (id=1, no has_samples) — no confirmation ever needed for generate-from-scratch
      // Override beforeEach mock: run 1 has no study availability (no samples for any study)
      mockGetStudyAvailability.mockResolvedValue([])
      mockValidateTrainingRun.mockResolvedValue(validationForRunEmpty)
      mockCreateSampleJob.mockResolvedValue({
        id: 'job-gen',
        training_run_name: 'qwen/psai4rt-v0.3.0',
        study_id: 'preset-1',
        study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        status: 'pending',
        total_items: 5,
        completed_items: 0,
        failed_items: 0,
        pending_items: 5,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-1')
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Click "Generate Samples" (not Regenerate — empty run)
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Generate Samples')
      await submitButton!.trigger('click')
      await flushPromises()

      // No confirmation dialog
      const confirmDialog = wrapper.findAllComponents(NModal).find(m => m.props('title') === 'Regenerate All Samples?')
      if (confirmDialog) {
        expect(confirmDialog.props('show')).toBe(false)
      }

      // Job created directly
      expect(mockCreateSampleJob).toHaveBeenCalledTimes(1)
    })

    // AC3: Closing the confirmation dialog via mask (update:show=false) is treated as cancel
    it('treats dialog mask-close as cancel (no job creation)', async () => {
      const wrapper = await mountAndFillRunWithSamples(validationComplete)

      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await nextTick()

      // Simulate mask close (update:show emitted with false)
      const confirmDialog = wrapper.findAllComponents(NModal).find(m => m.props('title') === 'Regenerate All Samples?')
      confirmDialog!.vm.$emit('update:show', false)
      await nextTick()

      expect(mockCreateSampleJob).not.toHaveBeenCalled()

      const updatedDialog = wrapper.findAllComponents(NModal).find(m => m.props('title') === 'Regenerate All Samples?')
      expect(updatedDialog!.props('show')).toBe(false)
    })

    // AC1 (race condition): Clicking Regenerate before validation returns still shows the
    // confirmation dialog. This covers the UAT-reported bug where clicking quickly after
    // the dialog opened bypassed the dialog (validationResult was null at submit time).
    it('shows confirmation dialog when validation has not yet returned (validationResult is null)', async () => {
      // Make validateTrainingRun return a promise that never resolves, simulating slow network.
      // This means validationResult.value stays null when the user clicks submit.
      mockValidateTrainingRun.mockReturnValue(new Promise(() => { /* never resolves */ }))
      mockCreateSampleJob.mockResolvedValue({
        id: 'job-regen-race',
        training_run_name: 'qwen/psai4rt-v0.4.0',
        study_id: 'preset-1',
        study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        status: 'pending',
        total_items: 3,
        completed_items: 0,
        failed_items: 0,
        pending_items: 3,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select run-with-samples and fill all required fields
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      // Do NOT await flushPromises here — this keeps validation in-flight
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', 'preset-1')
      await nextTick()

      // Click "Regenerate Samples" while validation is still in progress (result is null)
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await nextTick()

      // AC1: Confirmation dialog must appear even though validation hasn't returned
      const confirmDialog = wrapper.findAllComponents(NModal).find(m => m.props('title') === 'Regenerate All Samples?')
      expect(confirmDialog).toBeDefined()
      expect(confirmDialog!.props('show')).toBe(true)

      // No API call made yet
      expect(mockCreateSampleJob).not.toHaveBeenCalled()
    })
  })

  // B-106: Study regeneration (update in-place) launches a job
  describe('study regeneration job creation (B-106)', () => {
    // AC1: Regenerate launches a job for the selected training run
    it('creates a sample job with clear_existing when study-regenerate is emitted', async () => {
      const mockJob: SampleJob = {
        id: 'regen-job-1',
        training_run_name: runEmpty.name,
        study_id: 'preset-1',
        study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        vae: 'ae.safetensors',
        clip: 'clip_l.safetensors',
        status: 'pending',
        total_items: 10,
        completed_items: 0,
        failed_items: 0,
        pending_items: 10,
        checkpoint_filenames: [],
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      }
      mockCreateSampleJob.mockResolvedValue(mockJob)
      // StudyEditor mount triggers another listStudies call
      mockListStudies
        .mockResolvedValueOnce(sampleStudies)  // dialog mount
        .mockResolvedValueOnce(sampleStudies)  // StudyEditor own mount load
        .mockResolvedValueOnce(sampleStudies)  // refresh after study-regenerate

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select a training run
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      runSelect.vm.$emit('update:value', runEmpty.id)
      await flushPromises()

      // Open the study editor
      const manageBtn = wrapper.findAllComponents(NButton).find(b => b.text().includes('Manage Studies'))
      expect(manageBtn).toBeDefined()
      await manageBtn!.trigger('click')
      await flushPromises()

      // Emit study-regenerate from the editor
      const editor = wrapper.findComponent(StudyEditor)
      expect(editor.exists()).toBe(true)
      await editor.vm.$emit('study-regenerate', sampleStudies[0], [{ training_run_name: runEmpty.name, checkpoints_with_samples: 2, total_checkpoints: 5 }])
      await flushPromises()

      // AC1: Job created with clear_existing=true
      expect(mockCreateSampleJob).toHaveBeenCalledTimes(1)
      const call = mockCreateSampleJob.mock.calls[0][0]
      expect(call.training_run_name).toBe(runEmpty.name)
      expect(call.study_id).toBe('preset-1')
      // AC2: clear_existing is true for regeneration
      expect(call.clear_existing).toBe(true)

      // AC3: success event emitted (triggers job progress panel in App.vue)
      const emitted = wrapper.emitted('success')
      expect(emitted).toBeTruthy()

      // B-115: dialog should close after successful regeneration
      const updateShow = wrapper.emitted('update:show')
      expect(updateShow).toBeTruthy()
      expect(updateShow![updateShow!.length - 1]).toEqual([false])
    })

    // B-106: Regeneration handles API errors gracefully
    it('shows error when regeneration job creation fails', async () => {
      mockCreateSampleJob.mockRejectedValue({ message: 'ComfyUI unavailable' })
      mockListStudies
        .mockResolvedValueOnce(sampleStudies)
        .mockResolvedValueOnce(sampleStudies)
        .mockResolvedValueOnce(sampleStudies)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select a training run
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      runSelect.vm.$emit('update:value', runEmpty.id)
      await flushPromises()

      // Open editor and emit study-regenerate
      const manageBtn = wrapper.findAllComponents(NButton).find(b => b.text().includes('Manage Studies'))
      await manageBtn!.trigger('click')
      await flushPromises()

      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-regenerate', sampleStudies[0], [{ training_run_name: runEmpty.name, checkpoints_with_samples: 2, total_checkpoints: 5 }])
      await flushPromises()

      // Error should be displayed
      expect(wrapper.text()).toContain('ComfyUI unavailable')
      // success event should NOT be emitted
      expect(wrapper.emitted('success')).toBeUndefined()
    })

    // B-115: No job is created when no affected runs and no training run is selected
    // AC: dialog still closes so user isn't stranded
    it('does not create a job when no affected runs and no training run is selected, but closes dialog', async () => {
      mockListStudies
        .mockResolvedValueOnce(sampleStudies)
        .mockResolvedValueOnce(sampleStudies)
        .mockResolvedValueOnce(sampleStudies)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Do NOT select a training run

      // Open editor and emit study-regenerate with empty affected runs
      const manageBtn = wrapper.findAllComponents(NButton).find(b => b.text().includes('Manage Studies'))
      await manageBtn!.trigger('click')
      await flushPromises()

      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-regenerate', sampleStudies[0], [])
      await flushPromises()

      // No job creation attempted (no affected runs, no selected training run)
      expect(mockCreateSampleJob).not.toHaveBeenCalled()
      // B-115: dialog should still close so user is not stranded
      const updateShow = wrapper.emitted('update:show')
      expect(updateShow).toBeTruthy()
      expect(updateShow![updateShow!.length - 1]).toEqual([false])
    })

    // B-115: Creates jobs for multiple affected runs
    it('creates jobs for all affected runs in the list', async () => {
      const mockJob: SampleJob = {
        id: 'regen-job-multi',
        training_run_name: runEmpty.name,
        study_id: 'preset-1',
        study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        vae: 'ae.safetensors',
        clip: 'clip_l.safetensors',
        status: 'pending',
        total_items: 10,
        completed_items: 0,
        failed_items: 0,
        pending_items: 10,
        checkpoint_filenames: [],
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      }
      mockCreateSampleJob.mockResolvedValue(mockJob)
      mockListStudies
        .mockResolvedValueOnce(sampleStudies)
        .mockResolvedValueOnce(sampleStudies)
        .mockResolvedValueOnce(sampleStudies)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Open editor and emit study-regenerate with multiple affected runs
      const manageBtn = wrapper.findAllComponents(NButton).find(b => b.text().includes('Manage Studies'))
      await manageBtn!.trigger('click')
      await flushPromises()

      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-regenerate', sampleStudies[0], [
        { training_run_name: 'run-alpha', checkpoints_with_samples: 3, total_checkpoints: 5 },
        { training_run_name: 'run-beta', checkpoints_with_samples: 2, total_checkpoints: 4 },
      ])
      await flushPromises()

      // AC (B-115): Jobs created for each affected run with clear_existing
      expect(mockCreateSampleJob).toHaveBeenCalledTimes(2)
      expect(mockCreateSampleJob).toHaveBeenCalledWith(expect.objectContaining({
        training_run_name: 'run-alpha',
        study_id: 'preset-1',
        clear_existing: true,
      }))
      expect(mockCreateSampleJob).toHaveBeenCalledWith(expect.objectContaining({
        training_run_name: 'run-beta',
        study_id: 'preset-1',
        clear_existing: true,
      }))
    })
  })

  // B-107: State preservation after regenerate attempts
  describe('state preservation after regenerate attempt (B-107)', () => {
    beforeEach(() => {
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)
    })

    // AC: Checkpoint Status remains visible after a failed regenerate attempt (via StudyEditor)
    it('preserves Checkpoint Status when regeneration job creation fails', async () => {
      mockCreateSampleJob.mockRejectedValue({ message: 'ComfyUI unavailable' })
      mockValidateTrainingRun.mockResolvedValue(validationForRunEmpty)
      mockListStudies
        .mockResolvedValueOnce(sampleStudies)   // mount
        .mockResolvedValueOnce(sampleStudies)   // StudyEditor mount
        .mockResolvedValueOnce(sampleStudies)   // fetchStudies inside onStudyRegenerate

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run and study so that Checkpoint Status appears
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      runSelect.vm.$emit('update:value', runEmpty.id)
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      studySelect.vm.$emit('update:value', sampleStudies[0].id)
      await flushPromises()

      // AC: Checkpoint Status is visible before regeneration
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)

      // Open editor and trigger a failed regeneration
      const manageBtn = wrapper.findAllComponents(NButton).find(b => b.text().includes('Manage Studies'))
      await manageBtn!.trigger('click')
      await flushPromises()

      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-regenerate', sampleStudies[0], [{ training_run_name: runEmpty.name, checkpoints_with_samples: 2, total_checkpoints: 5 }])
      await flushPromises()

      // AC: Error is shown but Checkpoint Status is still visible
      expect(wrapper.text()).toContain('ComfyUI unavailable')
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)
    })

    // AC: After successful regeneration + close + reopen, state is restored from persistence
    it('restores Checkpoint Status after successful regeneration and dialog reopen', async () => {
      const mockJob: SampleJob = {
        id: 'regen-job-1',
        training_run_name: runEmpty.name,
        study_id: 'preset-1',
        study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        vae: 'ae.safetensors',
        clip: 'clip_l.safetensors',
        status: 'pending',
        total_items: 10,
        completed_items: 0,
        failed_items: 0,
        pending_items: 10,
        checkpoint_filenames: [],
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      }
      mockCreateSampleJob.mockResolvedValue(mockJob)
      mockValidateTrainingRun.mockResolvedValue(validationForRunEmpty)
      // Mount + StudyEditor mount + onStudyRegenerate fetchStudies + show watcher re-fetch
      mockListStudies.mockResolvedValue(sampleStudies)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run and study
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      runSelect.vm.$emit('update:value', runEmpty.id)
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      studySelect.vm.$emit('update:value', sampleStudies[0].id)
      await flushPromises()

      // Checkpoint Status visible before regeneration
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)

      // Open editor and trigger successful regeneration
      const manageBtn = wrapper.findAllComponents(NButton).find(b => b.text().includes('Manage Studies'))
      await manageBtn!.trigger('click')
      await flushPromises()

      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-regenerate', sampleStudies[0], [{ training_run_name: runEmpty.name, checkpoints_with_samples: 2, total_checkpoints: 5 }])
      await flushPromises()

      // Dialog should have emitted close (via update:show=false)
      expect(wrapper.emitted('update:show')).toBeTruthy()
      const showEvents = wrapper.emitted('update:show')!
      expect(showEvents[showEvents.length - 1]).toEqual([false])

      // Simulate dialog reopen (parent sets show back to true without prefillJob)
      await wrapper.setProps({ show: false })
      await flushPromises()
      await wrapper.setProps({ show: true, prefillJob: null })
      await flushPromises()

      // AC: After reopen, training run and study should be restored from persistence,
      // which triggers validation, making Checkpoint Status visible again
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)
    })

    // AC: Persisted study ID is not cleared when resetForm() sets selectedStudy to null
    it('does not clear persisted study when dialog is closed via resetForm', async () => {
      const mockJob: SampleJob = {
        id: 'regen-job-1',
        training_run_name: runEmpty.name,
        study_id: 'preset-1',
        study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        vae: 'ae.safetensors',
        clip: 'clip_l.safetensors',
        status: 'pending',
        total_items: 10,
        completed_items: 0,
        failed_items: 0,
        pending_items: 10,
        checkpoint_filenames: [],
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      }
      mockCreateSampleJob.mockResolvedValue(mockJob)
      mockValidateTrainingRun.mockResolvedValue(validationForRunEmpty)
      mockListStudies.mockResolvedValue(sampleStudies)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run and study to populate persistence
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      runSelect.vm.$emit('update:value', runEmpty.id)
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      studySelect.vm.$emit('update:value', sampleStudies[0].id)
      await flushPromises()

      // Verify persistence was written
      const stateBeforeClose = JSON.parse(localStorage.getItem(GENERATE_INPUTS_STORAGE_KEY) ?? '{}')
      expect(stateBeforeClose.lastStudyId).toBe('preset-1')
      expect(stateBeforeClose.lastTrainingRunId).toBe(runEmpty.id)

      // Trigger regeneration to cause close() + resetForm()
      const manageBtn = wrapper.findAllComponents(NButton).find(b => b.text().includes('Manage Studies'))
      await manageBtn!.trigger('click')
      await flushPromises()

      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-regenerate', sampleStudies[0], [{ training_run_name: runEmpty.name, checkpoints_with_samples: 2, total_checkpoints: 5 }])
      await flushPromises()

      // AC: After close()+resetForm(), persisted study and training run should NOT be cleared
      const stateAfterClose = JSON.parse(localStorage.getItem(GENERATE_INPUTS_STORAGE_KEY) ?? '{}')
      expect(stateAfterClose.lastStudyId).toBe('preset-1')
      expect(stateAfterClose.lastTrainingRunId).toBe(runEmpty.id)
    })

    // AC: Cancelled confirmation dialog does not corrupt state — validation results
    // and form selections remain intact after the user dismisses the confirm dialog.
    it('preserves Checkpoint Status after cancelling regeneration confirmation dialog', async () => {
      // Use a complete validation to trigger the confirmation dialog
      const validationComplete = {
        checkpoints: [
          { checkpoint: 'chk-a.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-b.safetensors', expected: 1, verified: 1, missing: 0 },
          { checkpoint: 'chk-c.safetensors', expected: 1, verified: 1, missing: 0 },
        ],
        expected_per_checkpoint: 1,
        total_expected: 3,
        total_verified: 3,
        total_actual: 3,
        total_missing: 0,
      }
      mockValidateTrainingRun.mockResolvedValue(validationComplete)
      mockCreateSampleJob.mockResolvedValue({
        id: 'job-regen',
        training_run_name: runWithSamples.name,
        study_id: 'preset-1',
        study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        status: 'pending',
        total_items: 3,
        completed_items: 0,
        failed_items: 0,
        pending_items: 3,
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
      })

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select run with samples and a study
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', runWithSamples.id)
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', sampleStudies[0].id)
      await flushPromises()

      // Checkpoint Status should be visible with validation results
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="validation-results"]').exists()).toBe(true)

      // Select all checkpoints so submit is enabled
      const selectAllBtn = wrapper.find('[data-testid="select-all-checkpoints"]')
      if (selectAllBtn.exists()) {
        await selectAllBtn.trigger('click')
        await nextTick()
      }

      // Click Regenerate to open confirmation dialog
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Regenerate Samples')
      await submitButton!.trigger('click')
      await nextTick()

      // Confirmation dialog should be open
      const confirmDialog = wrapper.findAllComponents(NModal).find(m => m.props('title') === 'Regenerate All Samples?')
      expect(confirmDialog!.props('show')).toBe(true)

      // Cancel the confirmation
      const cancelButton = wrapper.find('[data-testid="confirm-regen-cancel-button"]')
      await cancelButton.trigger('click')
      await nextTick()

      // AC: Checkpoint Status and validation results are still visible after cancel
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="validation-results"]').exists()).toBe(true)
      // AC: No API call was made
      expect(mockCreateSampleJob).not.toHaveBeenCalled()
    })

    // AC: Failed API call in doSubmit does not corrupt Generate Samples state.
    // Validation results, form selections, and checkpoint status remain visible.
    it('preserves Checkpoint Status when doSubmit API call fails', async () => {
      // runEmpty has no samples; override beforeEach mock so availability returns empty
      mockGetStudyAvailability.mockResolvedValue([])
      mockCreateSampleJob.mockRejectedValue({ message: 'Server error' })
      mockValidateTrainingRun.mockResolvedValue(validationForRunEmpty)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run (no samples) and study
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', runEmpty.id)
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', sampleStudies[0].id)
      await flushPromises()

      // Checkpoint Status visible before submit
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)

      // Click Generate Samples (no confirmation dialog for empty runs)
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text() === 'Generate Samples')
      await submitButton!.trigger('click')
      await flushPromises()

      // AC: Error shown but checkpoint status preserved
      expect(wrapper.text()).toContain('Server error')
      expect(wrapper.find('[data-testid="checkpoint-picker"]').exists()).toBe(true)
      // AC: Form selections are preserved (not cleared by the error)
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      expect(runSelect.props('value')).toBe(runEmpty.id)
      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(studySelect.props('value')).toBe(sampleStudies[0].id)
    })

    // AC: Validation result content (checkpoint counts) is preserved after failed
    // study regeneration, not just the container element.
    it('preserves validation result content after failed study regeneration', async () => {
      mockCreateSampleJob.mockRejectedValue({ message: 'ComfyUI unavailable' })
      mockValidateTrainingRun.mockResolvedValue(validationForRunEmpty)
      mockListStudies
        .mockResolvedValueOnce(sampleStudies)   // mount
        .mockResolvedValueOnce(sampleStudies)   // StudyEditor mount
        .mockResolvedValueOnce(sampleStudies)   // fetchStudies inside onStudyRegenerate

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select training run and study
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', runEmpty.id)
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', sampleStudies[0].id)
      await flushPromises()

      // Verify validation results are rendered (checkpoint rows)
      const resultsBefore = wrapper.find('[data-testid="validation-results"]')
      expect(resultsBefore.exists()).toBe(true)
      const rowsBefore = wrapper.findAll('[data-testid^="checkpoint-row-"]')
      expect(rowsBefore.length).toBe(2) // validationForRunEmpty has 2 checkpoints

      // Open editor and trigger a failed regeneration
      const manageBtn = wrapper.findAllComponents(NButton).find(b => b.text().includes('Manage Studies'))
      await manageBtn!.trigger('click')
      await flushPromises()

      const editor = wrapper.findComponent(StudyEditor)
      await editor.vm.$emit('study-regenerate', sampleStudies[0], [{ training_run_name: runEmpty.name, checkpoints_with_samples: 2, total_checkpoints: 5 }])
      await flushPromises()

      // AC: Validation results content is preserved (same number of checkpoint rows)
      const resultsAfter = wrapper.find('[data-testid="validation-results"]')
      expect(resultsAfter.exists()).toBe(true)
      const rowsAfter = wrapper.findAll('[data-testid^="checkpoint-row-"]')
      expect(rowsAfter.length).toBe(2)
    })
  })

  // S-133: Zebra striping on training run and study selectors
  describe('zebra striping on TR selectors (S-133)', () => {
    // AC: Training run selector dropdown has renderOption prop for zebra striping
    it('training run NSelect has renderOption prop for zebra striping', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      expect(typeof runSelect.props('renderOption')).toBe('function')
    })

    // AC: Even-indexed TR options (0, 2, ...) return the node unchanged
    it('renderOption returns node unchanged for even-indexed training run options', async () => {
      // Show all three runs so we have indices 0, 1, 2
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderOption = runSelect.props('renderOption') as (info: {
        node: unknown
        option: { value: string }
        selected: boolean
      }) => unknown

      // Index 0 (even) — runEmpty (id=1) should return node unchanged
      const sentinel = { type: 'div', props: {}, children: [] }
      const result = renderOption({ node: sentinel, option: { value: runEmpty.id }, selected: false })
      expect(result).toBe(sentinel)
    })

    // AC: Odd-indexed TR options (1, 3, ...) get a tinted background via cloneVNode
    it('renderOption injects background style for odd-indexed training run options', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderOption = runSelect.props('renderOption') as unknown as (info: {
        node: unknown
        option: { value: string }
        selected: boolean
      }) => { props?: { style?: { backgroundColor?: string } } }

      // Index 1 (odd) — runWithSamples (id=2) should get a background style
      const sentinel = { type: 'div', props: {}, children: [] }
      const result = renderOption({ node: sentinel, option: { value: runWithSamples.id }, selected: false })
      expect(result).not.toBe(sentinel)
      expect(result.props?.style?.backgroundColor).toBeDefined()
    })

    // AC: Study selector also has renderOption prop for zebra striping
    it('study NSelect has renderOption prop for zebra striping', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(typeof studySelect.props('renderOption')).toBe('function')
    })

    // AC: Even-indexed study options (0, 2, ...) return the node unchanged
    it('renderOption returns node unchanged for even-indexed study options', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderOption = studySelect.props('renderOption') as unknown as (info: {
        node: unknown
        option: { value: string }
        selected: boolean
      }) => unknown

      // Index 0 (even) — first study ('preset-1') should return node unchanged
      const sentinel = { type: 'div', props: {}, children: [] }
      const result = renderOption({ node: sentinel, option: { value: sampleStudies[0].id }, selected: false })
      expect(result).toBe(sentinel)
    })

    // AC: Odd-indexed study options (1, 3, ...) get a tinted background via cloneVNode
    it('renderOption injects background style for odd-indexed study options', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderOption = studySelect.props('renderOption') as unknown as (info: {
        node: unknown
        option: { value: string }
        selected: boolean
      }) => { props?: { style?: { backgroundColor?: string } } }

      // Index 1 (odd) — second study should get a background style
      const sentinel = { type: 'div', props: {}, children: [] }
      const result = renderOption({ node: sentinel, option: { value: sampleStudies[1].id }, selected: false })
      expect(result).not.toBe(sentinel)
      expect(result.props?.style?.backgroundColor).toBeDefined()
    })

    // AC: Zebra background uses a literal rgba value, not a CSS variable
    // (CSS variables do not resolve in inline styles outside scoped CSS context)
    it('renderOption uses an rgba literal for the zebra background, not a CSS variable', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderOption = runSelect.props('renderOption') as unknown as (info: {
        node: unknown
        option: { value: string }
        selected: boolean
      }) => { props?: { style?: { backgroundColor?: string } } }

      const sentinel = { type: 'div', props: {}, children: [] }
      const result = renderOption({ node: sentinel, option: { value: runWithSamples.id }, selected: false })
      // The background must be a literal color value (not a CSS variable like 'var(--bg-surface)')
      expect(result.props?.style?.backgroundColor).not.toMatch(/^var\(/)
    })
  })

  // B-098: Long name wrapping — training run selectors in GenSamples dialog
  describe('long name wrapping in GenSamples dialog (B-098)', () => {
    // AC: Training run NSelect has renderTag prop for closed-state wrapping
    it('training run NSelect has renderTag prop for closed-state long name wrapping', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      expect(typeof runSelect.props('renderTag')).toBe('function')
    })

    // AC: renderTag on training run NSelect produces a label span with white-space: normal (B-136: beads wrapped in flex div)
    it('training run renderTag produces a span with white-space: normal for wrapping', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderTag = runSelect.props('renderTag') as
        | ((props: { option: Record<string, unknown>; handleClose: () => void }) => unknown)
        | undefined
      expect(renderTag).toBeDefined()

      // B-136: renderTag now returns a flex div containing bead(s) + label span.
      // With no beads (_dualBead null/no activity or problem), the div has 1 child: the label span.
      const vnode = renderTag!({
        option: { label: 'very-long-training-run-name-that-should-wrap-instead-of-truncating', _dualBead: { activity: null, problem: null } },
        handleClose: () => {},
      }) as { children?: unknown[] }
      const children = vnode.children as Array<{ props?: { style?: { whiteSpace?: string; wordBreak?: string } } }>
      expect(Array.isArray(children)).toBe(true)
      // The last child is always the label text span
      const labelSpan = children[children.length - 1]
      expect(labelSpan.props?.style?.whiteSpace).toBe('normal')
      expect(labelSpan.props?.style?.wordBreak).toBe('break-word')
    })

    // AC: renderLabel on training run NSelect text span uses white-space: normal
    it('training run renderLabel text span has white-space: normal for dropdown option wrapping', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const renderLabel = runSelect.props('renderLabel') as (option: Record<string, unknown>) => unknown
      expect(renderLabel).toBeDefined()

      // Call renderLabel with no beads (just label text)
      const vnode = renderLabel({
        label: 'very-long-training-run-name-that-should-wrap',
        value: 99,
        _dualBead: { activity: null, problem: null },
      }) as { children?: unknown[] }

      // The last child should be the text span with wrapping styles
      const children = vnode.children as Array<{ props?: { style?: { whiteSpace?: string } } }>
      expect(Array.isArray(children)).toBe(true)
      const textSpan = children[children.length - 1]
      expect(textSpan.props?.style?.whiteSpace).toBe('normal')
    })

    // AC: Study NSelect has renderTag prop for closed-state wrapping
    it('study NSelect has renderTag prop for closed-state long name wrapping', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      expect(typeof studySelect.props('renderTag')).toBe('function')
    })

    // AC: renderTag on study NSelect produces a label span with white-space: normal (B-136: beads wrapped in flex div)
    it('study renderTag produces a span with white-space: normal for wrapping', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderTag = studySelect.props('renderTag') as
        | ((props: { option: Record<string, unknown>; handleClose: () => void }) => unknown)
        | undefined
      expect(renderTag).toBeDefined()

      // B-136: renderTag now returns a flex div containing bead(s) + label span.
      // With no beads (_dualBead null/no activity or problem), the div has 1 child: the label span.
      const vnode = renderTag!({
        option: { label: 'this-is-a-very-long-study-name-that-should-wrap-instead-of-truncating', _dualBead: { activity: null, problem: null } },
        handleClose: () => {},
      }) as { children?: unknown[] }
      const children = vnode.children as Array<{ props?: { style?: { whiteSpace?: string; wordBreak?: string } } }>
      expect(Array.isArray(children)).toBe(true)
      // The last child is always the label text span
      const labelSpan = children[children.length - 1]
      expect(labelSpan.props?.style?.whiteSpace).toBe('normal')
      expect(labelSpan.props?.style?.wordBreak).toBe('break-word')
    })

    // AC: renderLabel on study NSelect text span uses white-space: normal
    it('study renderLabel text span has white-space: normal for dropdown option wrapping', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => unknown
      expect(renderLabel).toBeDefined()

      const vnode = renderLabel({
        label: 'this-is-a-very-long-study-name-that-should-wrap',
        value: 'study-99',
        _dualBead: { activity: null, problem: null },
        _checkpointCounts: null,
      }) as { children?: unknown[] }

      const children = vnode.children as Array<{ props?: { style?: { whiteSpace?: string } } }>
      expect(Array.isArray(children)).toBe(true)
      const textSpan = children[children.length - 1]
      expect(textSpan.props?.style?.whiteSpace).toBe('normal')
    })

    // AC (B-098 UAT rework v2): Study NSelect is filterable so the input-collapse CSS
    // trick works and the closed-state selected value renders correctly via renderTag.
    it('study NSelect is filterable so closed-state display works consistently', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      // AC: filterable enables the same DOM structure as the training-run selector so
      // the CSS input-collapse and overlay-reflowing overrides apply correctly.
      expect(studySelect.props('filterable')).toBe(true)
    })
  })

  // AC: S-135 — Failed checkpoint indicator click navigates to failed job
  describe('failed bead navigation', () => {
    const failedJob: SampleJob = {
      id: 'job-failed-1',
      training_run_name: 'qwen/psai4rt-v0.4.0',
      study_id: 'preset-1', study_name: 'Quick Test',
      workflow_name: 'qwen-image.json',
      vae: 'ae.safetensors',
      clip: 'clip_l.safetensors',
      status: 'failed',
      total_items: 10,
      completed_items: 5,
      failed_items: 5,
      pending_items: 0,
      checkpoint_filenames: [],
      created_at: '2025-01-03T00:00:00Z',
      updated_at: '2025-01-03T00:00:00Z',
    }

    // AC: FE: Clicking failed checkpoint indicator closes Generate Samples dialog
    it('emits navigate-to-failed-job with job ID when red training run bead is clicked', async () => {
      mockListSampleJobs.mockResolvedValue([failedJob])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Show all runs
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      // Verify the run option has a red problem bead
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      const options = runSelect.props('options') as Array<{ label: string; value: string; _dualBead: DualBead }>
      const failedRunOpt = options.find(o => o.value === 'run-2')
      expect(failedRunOpt?._dualBead.problem).toBe('red')

      // AC: Verify the render function produces a clickable red bead
      const renderLabel = runSelect.props('renderLabel') as (option: Record<string, unknown>) => VNode
      const rendered = renderLabel(failedRunOpt as unknown as Record<string, unknown>)
      // The rendered VNode should have children including the red bead with an onClick handler
      const children = rendered.children as VNode[]
      const redBead = children.find((c: VNode) =>
        c.props?.['data-testid'] === 'run-bead-problem'
      )
      expect(redBead).toBeDefined()
      expect(redBead?.props?.onClick).toBeTypeOf('function')

      // Simulate click on the red bead
      redBead?.props?.onClick(new Event('click'))
      await nextTick()

      // AC: Should emit navigate-to-failed-job with the failed job's ID
      expect(wrapper.emitted('navigate-to-failed-job')).toBeTruthy()
      expect(wrapper.emitted('navigate-to-failed-job')![0]).toEqual(['job-failed-1'])
    })

    // AC: FE: Clicking failed study bead navigates to the correct failed job
    it('emits navigate-to-failed-job with job ID when red study bead is clicked', async () => {
      mockListSampleJobs.mockResolvedValue([failedJob])
      mockGetStudyAvailability.mockResolvedValue([
        { study_id: 'preset-1', study_name: 'Quick Test', sample_status: 'none', checkpoints_with_samples: 0, total_checkpoints: 3 },
      ])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Show all runs and select the run with failed job
      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()

      // Check study options have red bead
      const studySelect = wrapper.find('[data-testid="study-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      const studyOpts = studySelect.props('options') as Array<{ label: string; value: string; _dualBead: DualBead }>
      const failedStudyOpt = studyOpts.find(o => o.value === 'preset-1')
      expect(failedStudyOpt?._dualBead.problem).toBe('red')

      // AC: Verify the study render function produces a clickable red bead
      const renderLabel = studySelect.props('renderLabel') as (option: Record<string, unknown>) => VNode
      const rendered = renderLabel(failedStudyOpt as unknown as Record<string, unknown>)
      const children = rendered.children as VNode[]
      const redBead = children.find((c: VNode) =>
        c.props?.['data-testid'] === 'study-bead-problem'
      )
      expect(redBead).toBeDefined()
      expect(redBead?.props?.onClick).toBeTypeOf('function')

      // Simulate click on the red bead
      redBead?.props?.onClick(new Event('click'))
      await nextTick()

      // AC: Should emit navigate-to-failed-job with the failed job's ID
      expect(wrapper.emitted('navigate-to-failed-job')).toBeTruthy()
      expect(wrapper.emitted('navigate-to-failed-job')![0]).toEqual(['job-failed-1'])
    })

    // AC: FE: When multiple failed jobs exist, navigates to the most recent one
    it('navigates to the most recently updated failed job when multiple failed jobs exist', async () => {
      const olderFailedJob: SampleJob = {
        ...failedJob,
        id: 'job-failed-old',
        updated_at: '2025-01-01T00:00:00Z',
      }
      const newerFailedJob: SampleJob = {
        ...failedJob,
        id: 'job-failed-new',
        updated_at: '2025-01-05T00:00:00Z',
      }
      mockListSampleJobs.mockResolvedValue([olderFailedJob, newerFailedJob])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      const options = runSelect.props('options') as Array<{ label: string; value: string; _dualBead: DualBead }>
      const failedRunOpt = options.find(o => o.value === 'run-2')

      const renderLabel = runSelect.props('renderLabel') as (option: Record<string, unknown>) => VNode
      const rendered = renderLabel(failedRunOpt as unknown as Record<string, unknown>)
      const children = rendered.children as VNode[]
      const redBead = children.find((c: VNode) =>
        c.props?.['data-testid'] === 'run-bead-problem'
      )

      redBead?.props?.onClick(new Event('click'))
      await nextTick()

      // AC: Should navigate to the NEWER failed job (most recent updated_at)
      expect(wrapper.emitted('navigate-to-failed-job')![0]).toEqual(['job-failed-new'])
    })

    // AC: Red bead title includes "click to view job" hint
    it('red bead title includes navigation hint', async () => {
      mockListSampleJobs.mockResolvedValue([failedJob])

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      type DualBead = { activity: string | null; problem: string | null }
      const options = runSelect.props('options') as Array<{ label: string; value: string; _dualBead: DualBead }>
      const failedRunOpt = options.find(o => o.value === 'run-2')

      const renderLabel = runSelect.props('renderLabel') as (option: Record<string, unknown>) => VNode
      const rendered = renderLabel(failedRunOpt as unknown as Record<string, unknown>)
      const children = rendered.children as VNode[]
      const redBead = children.find((c: VNode) =>
        c.props?.['data-testid'] === 'run-bead-problem'
      )

      expect(redBead?.props?.title).toContain('click to view job')
    })

    // Shared factory: creates a completed_with_errors job with customizable id and study
    function createCweJob(id: string, overrides?: Partial<SampleJob>): SampleJob {
      return {
        id,
        training_run_name: 'qwen/psai4rt-v0.4.0',
        study_id: 'preset-1', study_name: 'Quick Test',
        workflow_name: 'qwen-image.json',
        vae: 'ae.safetensors',
        clip: 'clip_l.safetensors',
        status: 'completed_with_errors',
        total_items: 3,
        completed_items: 1,
        failed_items: 2,
        pending_items: 0,
        checkpoint_filenames: [],
        failed_item_details: [
          { checkpoint_filename: 'chk-a.safetensors', error_message: 'VRAM overflow' },
        ],
        created_at: '2025-01-02T00:00:00Z',
        updated_at: '2025-01-02T00:00:00Z',
        ...overrides,
      }
    }

    // Shared setup: mounts dialog with a CWE job, selects the run and study, returns wrapper
    async function setupCweWrapper(job: SampleJob, studyId = 'preset-1') {
      mockListSampleJobs.mockResolvedValue([job])
      mockValidateTrainingRun.mockResolvedValue(validationForRunWithSamples)
      mockGetStudyAvailability.mockResolvedValue(studyAvailabilityWithSamples)

      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      wrapper.find('[data-testid="show-all-runs-checkbox"]').findComponent(NCheckbox).vm.$emit('update:checked', true)
      await nextTick()
      wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect).vm.$emit('update:value', 'run-2')
      await flushPromises()
      wrapper.find('[data-testid="study-select"]').findComponent(NSelect).vm.$emit('update:value', studyId)
      await flushPromises()

      return wrapper
    }

    // AC: FE: Clicking failed checkpoint badge emits navigate-to-failed-job
    it('emits navigate-to-failed-job when clicking the failed checkpoint badge', async () => {
      const wrapper = await setupCweWrapper(createCweJob('job-cwe-nav'))

      const failedBadge = wrapper.find('[data-testid="checkpoint-failed-badge-chk-a.safetensors"]')
      expect(failedBadge.exists()).toBe(true)

      await failedBadge.trigger('click')

      // AC: Should emit navigate-to-failed-job with the completed_with_errors job's ID
      expect(wrapper.emitted('navigate-to-failed-job')).toBeTruthy()
      expect(wrapper.emitted('navigate-to-failed-job')![0]).toEqual(['job-cwe-nav'])
    })

    // AC: FE: Clicking failed checkpoint badge does not toggle the checkbox
    it('does not toggle checkpoint selection when clicking the failed badge', async () => {
      const wrapper = await setupCweWrapper(createCweJob('job-cwe-no-toggle'))

      const chkA = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      const checkedBefore = chkA.props('checked')

      const failedBadge = wrapper.find('[data-testid="checkpoint-failed-badge-chk-a.safetensors"]')
      await failedBadge.trigger('click')

      // Checkbox state should remain unchanged
      const chkAAfter = wrapper.find('[data-testid="checkpoint-row-chk-a.safetensors"]').findComponent(NCheckbox)
      expect(chkAAfter.props('checked')).toBe(checkedBefore)
    })

    // AC: FE: Failed checkpoint badge has clickable cursor style
    it('failed checkpoint badge has clickable class for pointer cursor', async () => {
      const wrapper = await setupCweWrapper(createCweJob('job-cwe-style'))

      const failedBadge = wrapper.find('[data-testid="checkpoint-failed-badge-chk-a.safetensors"]')
      expect(failedBadge.exists()).toBe(true)
      expect(failedBadge.classes()).toContain('failed-checkpoint-tag--clickable')
    })

    // AC: S-135 cross-study scoping — badge must NOT appear when the CWE job belongs to a different study
    it('does not show failed badge when completed_with_errors job belongs to a different study', async () => {
      // Job belongs to preset-2 but user selects preset-1
      const cweJobOtherStudy = createCweJob('job-cwe-other-study', {
        study_id: 'preset-2',
        study_name: 'Other Study',
      })
      const wrapper = await setupCweWrapper(cweJobOtherStudy, 'preset-1')

      // The failed badge should NOT exist because the CWE job is scoped to a different study
      const failedBadge = wrapper.find('[data-testid="checkpoint-failed-badge-chk-a.safetensors"]')
      expect(failedBadge.exists()).toBe(false)
    })
  })

  // S-148: LoRA training run badge and job launch UX
  describe('LoRA training run support (S-148)', () => {

    // AC: Training run list shows LoRA/Checkpoint badge based on kind field
    it('includes _kind metadata in training run options for badge rendering', async () => {
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
      mockListStudies.mockResolvedValue(allStudiesWithLora)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Find the training run NSelect by data-testid parent
      const trainingRunSelectWrapper = wrapper.find('[data-testid="training-run-select"]')
      expect(trainingRunSelectWrapper.exists()).toBe(true)

      // Get the NSelect component within the testid wrapper
      const selects = wrapper.findAllComponents(NSelect)
      const trainingRunSelect = selects[0]
      const optionData = trainingRunSelect.props('options') as Array<Record<string, unknown>>

      // LoRA training run should have _kind = 'lora'
      const loraOption = optionData.find(o => o.value === runLora.id)
      expect(loraOption).toBeDefined()
      expect(loraOption!._kind).toBe('lora')

      // Checkpoint runs should have _kind = 'checkpoint'
      const checkpointOption = optionData.find(o => o.value === runEmpty.id)
      expect(checkpointOption).toBeDefined()
      expect(checkpointOption!._kind).toBe('checkpoint')
    })

    // AC: Job launch dialog shows base model dropdown when training run kind is lora
    it('shows base model dropdown when LoRA training run is selected', async () => {
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
      mockListStudies.mockResolvedValue(allStudiesWithLora)
      mockGetBaseModels.mockResolvedValue({ models: unetModels })
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Initially no base model field visible
      expect(wrapper.find('[data-testid="base-model-field"]').exists()).toBe(false)

      // Select the LoRA training run
      const selects = wrapper.findAllComponents(NSelect)
      const trainingRunSelect = selects[0]
      await trainingRunSelect.vm.$emit('update:value', runLora.id)
      await flushPromises()

      // Base model dropdown should now be visible
      expect(wrapper.find('[data-testid="base-model-field"]').exists()).toBe(true)

      // B-143: Should have fetched base models from dedicated endpoint (not ComfyUI)
      expect(mockGetBaseModels).toHaveBeenCalled()
    })

    // AC: Job launch dialog hides base model dropdown for checkpoint training runs
    it('hides base model dropdown for checkpoint training runs', async () => {
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
      mockListStudies.mockResolvedValue(allStudiesWithLora)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select a checkpoint training run
      const selects = wrapper.findAllComponents(NSelect)
      const trainingRunSelect = selects[0]
      await trainingRunSelect.vm.$emit('update:value', runEmpty.id)
      await flushPromises()

      // Base model dropdown should NOT be visible
      expect(wrapper.find('[data-testid="base-model-field"]').exists()).toBe(false)
    })

    // AC: Workflow template dropdown filters to show only lora-capable workflows for LoRA runs
    // Studies are reusable across any training run kind — all studies should be
    // shown regardless of whether the selected training run is LoRA or checkpoint.
    it('shows all studies for LoRA training runs (studies are reusable)', async () => {
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
      mockListStudies.mockResolvedValue(allStudiesWithLora)
      mockGetBaseModels.mockResolvedValue({ models: unetModels })
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select the LoRA training run
      const selects = wrapper.findAllComponents(NSelect)
      const trainingRunSelect = selects[0]
      await trainingRunSelect.vm.$emit('update:value', runLora.id)
      await flushPromises()

      // All studies should be visible — studies are reusable across run kinds
      const studySelect = selects[1]
      const studyOpts = studySelect.props('options') as Array<Record<string, unknown>>
      const studyLabels = studyOpts.map(o => o.label)

      expect(studyLabels).toContain('LoRA Quick Test')
      expect(studyLabels).toContain('Quick Test')
      expect(studyLabels).toContain('Full Test')
    })

    // Studies are reusable — checkpoint runs also show all studies including LoRA-capable ones
    it('shows all studies for checkpoint training runs (studies are reusable)', async () => {
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
      mockListStudies.mockResolvedValue(allStudiesWithLora)
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select a checkpoint training run
      const selects = wrapper.findAllComponents(NSelect)
      const trainingRunSelect = selects[0]
      await trainingRunSelect.vm.$emit('update:value', runEmpty.id)
      await flushPromises()

      // All studies should be visible — studies are reusable across run kinds
      const studySelect = selects[1]
      const studyOpts = studySelect.props('options') as Array<Record<string, unknown>>
      const studyLabels = studyOpts.map(o => o.label)

      expect(studyLabels).toContain('LoRA Quick Test')
      expect(studyLabels).toContain('Quick Test')
      expect(studyLabels).toContain('Full Test')
    })

    // AC: Job creation payload includes base_model field for LoRA jobs
    it('includes base_model in job creation payload for LoRA runs', async () => {
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
      mockListStudies.mockResolvedValue(allStudiesWithLora)
      mockGetBaseModels.mockResolvedValue({ models: unetModels })
      mockCreateSampleJob.mockResolvedValue({ id: 'job-1', status: 'pending' })
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select LoRA training run
      const selects = wrapper.findAllComponents(NSelect)
      await selects[0].vm.$emit('update:value', runLora.id)
      await flushPromises()

      // Select LoRA study
      await selects[1].vm.$emit('update:value', 'lora-study-1')
      await flushPromises()

      // Select base model - need to find the base model select (third NSelect)
      const allSelects = wrapper.findAllComponents(NSelect)
      const baseModelSelect = allSelects.find(s =>
        s.element.closest('[data-testid="base-model-field"]'),
      )
      expect(baseModelSelect).toBeDefined()
      await baseModelSelect!.vm.$emit('update:value', 'flux1-dev.safetensors')
      await nextTick()

      // Submit the job
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text().includes('Generate'))
      expect(submitButton).toBeDefined()
      await submitButton!.trigger('click')
      await flushPromises()

      // Verify the payload includes base_model
      expect(mockCreateSampleJob).toHaveBeenCalledWith(
        expect.objectContaining({
          training_run_name: 'my-lora-adapter-v1',
          study_id: 'lora-study-1',
          base_model: 'flux1-dev.safetensors',
        }),
      )
    })

    // S-188: base-model images checkbox
    describe('include base model images (S-188)', () => {
      async function selectLoraRunAndStudy() {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        mockCreateSampleJob.mockResolvedValue({ id: 'job-1', status: 'pending' })
        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()
        const selects = wrapper.findAllComponents(NSelect)
        await selects[0].vm.$emit('update:value', runLora.id)
        await flushPromises()
        await selects[1].vm.$emit('update:value', 'lora-study-1')
        await flushPromises()
        const baseModelSelect = wrapper
          .findAllComponents(NSelect)
          .find((s) => s.element.closest('[data-testid="base-model-field"]'))
        await baseModelSelect!.vm.$emit('update:value', 'flux1-dev.safetensors')
        await nextTick()
        return wrapper
      }

      async function submit(wrapper: ReturnType<typeof mount>) {
        const submitButton = wrapper.findAllComponents(NButton).find((b) => b.text().includes('Generate'))
        await submitButton!.trigger('click')
        await flushPromises()
      }

      // AC: checkbox is shown for LoRA runs and checked by default
      it('shows the checkbox, checked by default, for LoRA runs', async () => {
        const wrapper = await selectLoraRunAndStudy()
        const field = wrapper.find('[data-testid="include-base-images-field"]')
        expect(field.exists()).toBe(true)
        expect(field.findComponent(NCheckbox).props('checked')).toBe(true)
        expect(field.text()).toContain('Include base model images')
      })

      // AC: non-LoRA runs have no separate base model, so the checkbox is hidden
      it('hides the checkbox for checkpoint runs and omits include_base_images', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockCreateSampleJob.mockResolvedValue({ id: 'job-1', status: 'pending' })
        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()
        const selects = wrapper.findAllComponents(NSelect)
        await selects[0].vm.$emit('update:value', runEmpty.id)
        await flushPromises()
        await selects[1].vm.$emit('update:value', 'lora-study-1')
        await flushPromises()
        expect(wrapper.find('[data-testid="include-base-images-field"]').exists()).toBe(false)

        await submit(wrapper)
        expect(mockCreateSampleJob).toHaveBeenCalled()
        expect(mockCreateSampleJob.mock.calls[0][0]).not.toHaveProperty('include_base_images')
      })

      // AC: payload carries include_base_images=true by default
      it('sends include_base_images: true by default', async () => {
        const wrapper = await selectLoraRunAndStudy()
        await submit(wrapper)
        expect(mockCreateSampleJob).toHaveBeenCalledWith(
          expect.objectContaining({ base_model: 'flux1-dev.safetensors', include_base_images: true }),
        )
      })

      it('sends include_base_images: false when unchecked', async () => {
        const wrapper = await selectLoraRunAndStudy()
        await wrapper
          .find('[data-testid="include-base-images-field"]')
          .findComponent(NCheckbox)
          .vm.$emit('update:checked', false)
        await nextTick()
        await submit(wrapper)
        expect(mockCreateSampleJob).toHaveBeenCalledWith(
          expect.objectContaining({ include_base_images: false }),
        )
      })

      // AC: the image-count preview includes the base images when checked
      it('adds one set of study cells to the total image count when checked', async () => {
        const wrapper = await selectLoraRunAndStudy()
        // loraStudy has 1 image per checkpoint; the run has 2 checkpoints.
        const total = () => wrapper.find('.total-images').text()
        expect(wrapper.find('[data-testid="base-images-count"]').exists()).toBe(true)
        const withBase = Number(total().replace(/\D/g, ''))
        await wrapper
          .find('[data-testid="include-base-images-field"]')
          .findComponent(NCheckbox)
          .vm.$emit('update:checked', false)
        await nextTick()
        expect(wrapper.find('[data-testid="base-images-count"]').exists()).toBe(false)
        expect(withBase - Number(total().replace(/\D/g, ''))).toBe(1)
      })
    })

    // AC: LoRA runs require base model selection to submit
    it('disables submit button when LoRA run has no base model selected', async () => {
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
      mockListStudies.mockResolvedValue(allStudiesWithLora)
      mockGetBaseModels.mockResolvedValue({ models: unetModels })
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select LoRA training run
      const selects = wrapper.findAllComponents(NSelect)
      await selects[0].vm.$emit('update:value', runLora.id)
      await flushPromises()

      // Select LoRA study
      await selects[1].vm.$emit('update:value', 'lora-study-1')
      await flushPromises()

      // Do NOT select a base model — submit should be disabled
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text().includes('Generate'))
      expect(submitButton).toBeDefined()
      expect(submitButton!.props('disabled')).toBe(true)
    })

    // AC: Checkpoint jobs do NOT include base_model in payload
    it('does not include base_model in payload for checkpoint runs', async () => {
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
      mockListStudies.mockResolvedValue(allStudiesWithLora)
      mockCreateSampleJob.mockResolvedValue({ id: 'job-1', status: 'pending' })
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select checkpoint training run and study
      const selects = wrapper.findAllComponents(NSelect)
      await selects[0].vm.$emit('update:value', runEmpty.id)
      await flushPromises()
      await selects[1].vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Submit
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text().includes('Generate'))
      await submitButton!.trigger('click')
      await flushPromises()

      // Verify no base_model in payload
      const payload = mockCreateSampleJob.mock.calls[0][0]
      expect(payload.base_model).toBeUndefined()
    })
  })

  // B-140: LoRA workflow compatibility filtering
  describe('LoRA workflow compatibility (B-140)', () => {
    beforeEach(() => {
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
      mockListSampleJobs.mockResolvedValue([])
      mockListWorkflows.mockResolvedValue(sampleWorkflows)
      mockListStudies.mockResolvedValue(allStudiesWithLora)
      mockGetBaseModels.mockResolvedValue({ models: unetModels })
      mockGetCheckpointMetadata.mockResolvedValue({ metadata: {} })
      mockValidateTrainingRun.mockResolvedValue({
        total_expected: 1,
        total_actual: 0,
        total_missing: 1,
        checkpoints: [
          { checkpoint: 'chk-lora-1.safetensors', expected: 1, verified: 0, missing: 1, extra: 0, mismatched: 0 },
          { checkpoint: 'chk-lora-2.safetensors', expected: 1, verified: 0, missing: 1, extra: 0, mismatched: 0 },
        ],
      })
      mockGetStudyAvailability.mockResolvedValue([])
    })

    // AC: Study options show incompatibility badge for non-LoRA studies when a LoRA run is selected
    it('marks non-LoRA studies as incompatible in study options when LoRA run is selected', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select the LoRA training run
      const selects = wrapper.findAllComponents(NSelect)
      await selects[0].vm.$emit('update:value', runLora.id)
      await flushPromises()

      // Study options should include _compatible metadata
      const studySelect = selects[1]
      const studyOptions = studySelect.props('options') as Array<Record<string, unknown>>

      // Non-LoRA studies (using qwen-image.json, no workflow, etc.) should be incompatible
      const nonLoraStudy = studyOptions.find(o => o.value === 'preset-1')
      expect(nonLoraStudy).toBeDefined()
      expect(nonLoraStudy!._compatible).toBe(false)

      // LoRA study (using qwen-image-lora.json) should be compatible
      const loraStudyOption = studyOptions.find(o => o.value === 'lora-study-1')
      expect(loraStudyOption).toBeDefined()
      expect(loraStudyOption!._compatible).toBe(true)
    })

    // AC: All studies are compatible when a checkpoint (non-LoRA) run is selected
    it('marks all studies as compatible when a checkpoint run is selected', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select a checkpoint training run
      const selects = wrapper.findAllComponents(NSelect)
      await selects[0].vm.$emit('update:value', runEmpty.id)
      await flushPromises()

      // All study options should be compatible
      const studySelect = selects[1]
      const studyOptions = studySelect.props('options') as Array<Record<string, unknown>>
      for (const opt of studyOptions) {
        expect(opt._compatible).toBe(true)
      }
    })

    // AC: Launch button is disabled when selected study is incompatible with LoRA run
    it('disables launch button when incompatible study is selected for LoRA run', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select LoRA training run
      wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
      await flushPromises()

      // Select a non-LoRA study (incompatible)
      wrapper.findAllComponents(NSelect)[1].vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Select base model (required for LoRA) — re-query selects since base model select appeared
      const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
      await baseModelSelect.vm.$emit('update:value', 'flux1-dev.safetensors')
      await flushPromises()

      // Submit button should be disabled due to incompatible workflow
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text().includes('Generate'))
      expect(submitButton).toBeDefined()
      expect(submitButton!.props('disabled')).toBe(true)
    })

    // AC: Warning alert shown when incompatible study is selected for LoRA run
    it('shows incompatibility warning when non-LoRA study is selected for LoRA run', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select LoRA training run
      const selects = wrapper.findAllComponents(NSelect)
      await selects[0].vm.$emit('update:value', runLora.id)
      await flushPromises()

      // Select a non-LoRA study
      await selects[1].vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // Incompatibility warning should be visible
      const warning = wrapper.find('[data-testid="study-incompatible-warning"]')
      expect(warning.exists()).toBe(true)
    })

    // AC: No incompatibility warning when a LoRA-compatible study is selected
    it('does not show incompatibility warning when LoRA-compatible study is selected', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select LoRA training run
      const selects = wrapper.findAllComponents(NSelect)
      await selects[0].vm.$emit('update:value', runLora.id)
      await flushPromises()

      // Select the LoRA study (compatible)
      await selects[1].vm.$emit('update:value', 'lora-study-1')
      await flushPromises()

      // No incompatibility warning
      const warning = wrapper.find('[data-testid="study-incompatible-warning"]')
      expect(warning.exists()).toBe(false)
    })

    // AC: Launch button is enabled when LoRA study + LoRA run + base model are selected
    it('enables launch button when compatible LoRA study is selected with base model', async () => {
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select LoRA training run
      wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
      await flushPromises()

      // Select LoRA study (compatible)
      wrapper.findAllComponents(NSelect)[1].vm.$emit('update:value', 'lora-study-1')
      await flushPromises()

      // Select base model — re-query selects since base model select appeared
      const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
      await baseModelSelect.vm.$emit('update:value', 'flux1-dev.safetensors')
      await flushPromises()

      // Submit button should be enabled
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text().includes('Generate'))
      expect(submitButton).toBeDefined()
      expect(submitButton!.props('disabled')).toBe(false)
    })

    // B-145: Base model remembered from existing samples when no loaded job exists.
    // The backend reports the base-model directory names that produced existing
    // samples via StudyAvailability.base_models. The dialog must pre-select the
    // matching dropdown option when a LoRA run + study with existing samples is
    // chosen and no base model is currently selected.
    describe('remembered base model from existing samples (B-145)', () => {
      // AC: base model dropdown pre-selects the remembered base model when a
      // run/study with existing samples is chosen.
      it('pre-selects the base model derived from existing sample metadata', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        // Availability reports a base-model dir name (filename sans extension)
        // matching the 'flux1-dev.safetensors' dropdown option.
        mockGetStudyAvailability.mockResolvedValue([
          {
            study_id: 'lora-study-1',
            study_name: 'LoRA Quick Test',
            has_samples: true,
            sample_status: 'complete',
            checkpoints_with_samples: 2,
            total_checkpoints: 2,
            base_models: ['flux1-dev'],
          },
        ])

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
        await flushPromises()
        wrapper.findAllComponents(NSelect)[1].vm.$emit('update:value', 'lora-study-1')
        await flushPromises()

        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        expect(baseModelSelect.props('value')).toBe('flux1-dev.safetensors')
      })

      // AC: when no prior base model exists, the dropdown remains empty without error.
      it('leaves the base model dropdown empty when no prior samples exist', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        // Availability reports no base models for the study.
        mockGetStudyAvailability.mockResolvedValue([
          {
            study_id: 'lora-study-1',
            study_name: 'LoRA Quick Test',
            has_samples: false,
            sample_status: 'none',
            checkpoints_with_samples: 0,
            total_checkpoints: 2,
            base_models: [],
          },
        ])

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
        await flushPromises()
        wrapper.findAllComponents(NSelect)[1].vm.$emit('update:value', 'lora-study-1')
        await flushPromises()

        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        expect(baseModelSelect.props('value')).toBeNull()
      })

      // AC: when the persisted base model is not among the current dropdown
      // options (e.g. the file was removed), the dropdown stays empty without error.
      it('leaves the dropdown empty when the remembered base model is no longer available', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        mockGetStudyAvailability.mockResolvedValue([
          {
            study_id: 'lora-study-1',
            study_name: 'LoRA Quick Test',
            has_samples: true,
            sample_status: 'complete',
            checkpoints_with_samples: 2,
            total_checkpoints: 2,
            base_models: ['some-removed-model'],
          },
        ])

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
        await flushPromises()
        wrapper.findAllComponents(NSelect)[1].vm.$emit('update:value', 'lora-study-1')
        await flushPromises()

        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        expect(baseModelSelect.props('value')).toBeNull()
      })

      // AC: existing restore-from-loaded-job behavior is preserved. When a base
      // model is already selected (e.g. from prefillJob), the remembered-from-disk
      // resolution must not override it.
      it('does not override a base model already restored from a loaded job', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        // Availability would resolve to a different base model than the prefilled job.
        mockGetStudyAvailability.mockResolvedValue([
          {
            study_id: 'lora-study-1',
            study_name: 'LoRA Quick Test',
            has_samples: true,
            sample_status: 'complete',
            checkpoints_with_samples: 2,
            total_checkpoints: 2,
            base_models: ['flux1-dev'],
          },
        ])

        const prefillJob: SampleJob = {
          id: 'job-99',
          training_run_name: 'my-lora-adapter-v1',
          study_id: 'lora-study-1',
          study_name: 'LoRA Quick Test',
          workflow_name: 'qwen-image-lora.json',
          vae: 'ae.safetensors',
          clip: 'clip_l.safetensors',
          base_model: 'sd15-base.safetensors',
          checkpoint_filenames: [],
          status: 'completed',
          total_items: 2,
          completed_items: 2,
          failed_items: 0,
          pending_items: 0,
          created_at: '2025-01-01T00:00:00Z',
          updated_at: '2025-01-01T00:00:00Z',
        }

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true, prefillJob },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        // The base model from the loaded job must be preserved, not overwritten
        // by the remembered-from-disk value (flux1-dev.safetensors).
        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        expect(baseModelSelect.props('value')).toBe('sd15-base.safetensors')
      })
    })

    // S-179: For a FRESH LoRA run (no prior samples, nothing remembered), default
    // the base model from the checkpoint's ss_ training metadata when a
    // base_model_dir option matches by basename. Never guesses or overrides a
    // remembered/user selection, and only applies to LoRA runs.
    describe('base model default from checkpoint ss_ metadata (S-179)', () => {
      // AC: fresh LoRA run whose ss_ metadata names a present base model ->
      // that base model is pre-selected.
      it('pre-selects the base model named by ss_sd_model_name for a fresh LoRA run', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        // Fresh run: availability reports no samples for any study.
        mockGetStudyAvailability.mockResolvedValue([])
        // Checkpoint metadata names a base model present in base_model_dir.
        mockGetCheckpointMetadata.mockResolvedValue({
          metadata: { ss_sd_model_name: 'flux1-dev.safetensors' },
        })

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
        await flushPromises()

        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        expect(baseModelSelect.props('value')).toBe('flux1-dev.safetensors')
      })

      // AC: metadata match is by basename (case-insensitive, extension-stripped),
      // so a full path / differing case still resolves.
      it('matches the ss_ reference by basename ignoring path and case', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        mockGetStudyAvailability.mockResolvedValue([])
        // A full path with different casing and no extension in the option list.
        mockGetCheckpointMetadata.mockResolvedValue({
          metadata: { ss_sd_model_name: '/models/unet/SD15-Base' },
        })

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
        await flushPromises()

        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        expect(baseModelSelect.props('value')).toBe('sd15-base.safetensors')
      })

      // AC: falls back through the preference order when the primary field is absent.
      it('falls back to ss_pretrained_model_name_or_path then ss_base_model_version', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        mockGetStudyAvailability.mockResolvedValue([])
        mockGetCheckpointMetadata.mockResolvedValue({
          metadata: { ss_pretrained_model_name_or_path: 'flux1-dev.safetensors' },
        })

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
        await flushPromises()

        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        expect(baseModelSelect.props('value')).toBe('flux1-dev.safetensors')
      })

      // AC: fresh LoRA run whose metadata names an absent/unparseable base model ->
      // the select stays empty, no error surfaced.
      it('leaves the base model empty when the ss_ reference matches no option', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        mockGetStudyAvailability.mockResolvedValue([])
        mockGetCheckpointMetadata.mockResolvedValue({
          metadata: { ss_sd_model_name: 'some-model-not-on-disk.safetensors' },
        })

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
        await flushPromises()

        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        expect(baseModelSelect.props('value')).toBeNull()
        expect(wrapper.find('[data-testid="base-models-fetch-error"]').exists()).toBe(false)
      })

      // AC: metadata is missing / has no ss_ base-model field -> select stays empty.
      it('leaves the base model empty when the checkpoint has no ss_ base-model metadata', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        mockGetStudyAvailability.mockResolvedValue([])
        mockGetCheckpointMetadata.mockResolvedValue({ metadata: {} })

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
        await flushPromises()

        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        expect(baseModelSelect.props('value')).toBeNull()
      })

      // AC: the metadata default must never override a base model remembered from
      // prior samples. Here availability names a remembered base model AND the
      // checkpoint metadata names a different present base model — remembered wins.
      it('does not override a base model remembered from existing samples', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        // Existing samples remember 'sd15-base' for the study.
        mockGetStudyAvailability.mockResolvedValue([
          {
            study_id: 'lora-study-1',
            study_name: 'LoRA Quick Test',
            has_samples: true,
            sample_status: 'complete',
            checkpoints_with_samples: 2,
            total_checkpoints: 2,
            base_models: ['sd15-base'],
          },
        ])
        // Metadata would resolve to a DIFFERENT present base model.
        mockGetCheckpointMetadata.mockResolvedValue({
          metadata: { ss_sd_model_name: 'flux1-dev.safetensors' },
        })

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
        await flushPromises()
        wrapper.findAllComponents(NSelect)[1].vm.$emit('update:value', 'lora-study-1')
        await flushPromises()

        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        expect(baseModelSelect.props('value')).toBe('sd15-base.safetensors')
      })

      // AC: the metadata default must never override a user's explicit choice.
      it('does not override an explicit user base model selection', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        // Delay availability so the user can choose before the metadata default runs.
        let resolveAvailability!: () => void
        mockGetStudyAvailability.mockReturnValue(
          new Promise((resolve) => {
            resolveAvailability = () => resolve([])
          }),
        )
        mockGetCheckpointMetadata.mockResolvedValue({
          metadata: { ss_sd_model_name: 'flux1-dev.safetensors' },
        })

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runLora.id)
        await flushPromises()

        // User picks a base model explicitly before availability resolves.
        const baseModelSelect = wrapper.find('[data-testid="base-model-select"]').findComponent(NSelect)
        await baseModelSelect.vm.$emit('update:value', 'sd15-base.safetensors')
        await flushPromises()

        // Now availability resolves; the metadata default must not override the choice.
        resolveAvailability()
        await flushPromises()

        expect(baseModelSelect.props('value')).toBe('sd15-base.safetensors')
      })

      // AC: the metadata lookup runs only for LoRA runs — a checkpoint (non-LoRA)
      // run must not get a base-model default even when its metadata names a
      // present base model (the base-model field is LoRA-only and stays absent).
      it('does not apply the metadata base-model default for non-LoRA runs', async () => {
        mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
        mockListStudies.mockResolvedValue(allStudiesWithLora)
        mockGetBaseModels.mockResolvedValue({ models: unetModels })
        mockGetStudyAvailability.mockResolvedValue([])
        // Even though metadata names a present base model, a checkpoint run must
        // not surface or default a base model.
        mockGetCheckpointMetadata.mockResolvedValue({
          metadata: { ss_sd_model_name: 'flux1-dev.safetensors' },
        })

        const wrapper = mount(JobLaunchDialog, {
          props: { show: true },
          global: { stubs: { Teleport: true } },
        })
        await flushPromises()

        // runEmpty is a checkpoint (non-LoRA) run.
        wrapper.findAllComponents(NSelect)[0].vm.$emit('update:value', runEmpty.id)
        await flushPromises()

        // The base-model selector is LoRA-only and must not render for a checkpoint run.
        expect(wrapper.find('[data-testid="base-model-field"]').exists()).toBe(false)
      })
    })

    // AC: Existing non-LoRA study + checkpoint run combinations are unaffected
    it('does not affect non-LoRA study + checkpoint run combinations', async () => {
      mockCreateSampleJob.mockResolvedValue({ id: 'job-1', status: 'pending' })
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Select checkpoint training run
      const selects = wrapper.findAllComponents(NSelect)
      await selects[0].vm.$emit('update:value', runEmpty.id)
      await flushPromises()

      // Select non-LoRA study — should be compatible with checkpoint runs
      await selects[1].vm.$emit('update:value', 'preset-1')
      await flushPromises()

      // No incompatibility warning
      const warning = wrapper.find('[data-testid="study-incompatible-warning"]')
      expect(warning.exists()).toBe(false)

      // Submit button should be enabled
      const buttons = wrapper.findAllComponents(NButton)
      const submitButton = buttons.find(b => b.text().includes('Generate'))
      expect(submitButton).toBeDefined()
      expect(submitButton!.props('disabled')).toBe(false)
    })
  })

  // S-169: Initial fetches must surface a visible error with a retry affordance
  // instead of silently rendering empty selectors (indistinguishable from
  // "no data exists").
  describe('initial fetch error states (S-169)', () => {
    it('shows an inline error with a retry button when the training runs fetch fails', async () => {
      mockGetCheckpointTrainingRuns.mockRejectedValue(new Error('boom'))
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const errorBlock = wrapper.find('[data-testid="training-runs-fetch-error"]')
      expect(errorBlock.exists()).toBe(true)
      expect(errorBlock.text()).toContain('Failed to load training runs')
      expect(wrapper.find('[data-testid="training-runs-retry-button"]').exists()).toBe(true)
    })

    it('clears the training runs error and reloads when Retry is clicked', async () => {
      mockGetCheckpointTrainingRuns.mockRejectedValueOnce(new Error('boom'))
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()
      expect(wrapper.find('[data-testid="training-runs-fetch-error"]').exists()).toBe(true)

      // Next call succeeds.
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRuns)
      await wrapper.find('[data-testid="training-runs-retry-button"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-testid="training-runs-fetch-error"]').exists()).toBe(false)
      // Retry forces a backend rescan (B-142 force-refresh path).
      expect(mockGetCheckpointTrainingRuns).toHaveBeenLastCalledWith(true)
    })

    it('shows an inline error with a retry button when the studies fetch fails', async () => {
      mockListStudies.mockRejectedValue(new Error('boom'))
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const errorBlock = wrapper.find('[data-testid="studies-fetch-error"]')
      expect(errorBlock.exists()).toBe(true)
      expect(errorBlock.text()).toContain('Failed to load studies')

      // Next call succeeds.
      mockListStudies.mockResolvedValue(sampleStudies)
      await wrapper.find('[data-testid="studies-retry-button"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-testid="studies-fetch-error"]').exists()).toBe(false)
    })

    it('shows an inline error with a retry button when the base models fetch fails for a LoRA run', async () => {
      mockGetCheckpointTrainingRuns.mockResolvedValue(allTrainingRunsWithLora)
      mockListStudies.mockResolvedValue(allStudiesWithLora)
      mockGetBaseModels.mockRejectedValue(new Error('boom'))
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      // Selecting the LoRA run triggers fetchBaseModels.
      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      await runSelect.vm.$emit('update:value', runLora.id)
      await flushPromises()

      const errorBlock = wrapper.find('[data-testid="base-models-fetch-error"]')
      expect(errorBlock.exists()).toBe(true)
      expect(errorBlock.text()).toContain('Failed to load base models')

      // Retry succeeds and clears the error.
      mockGetBaseModels.mockResolvedValue({ models: ['qwen/base.safetensors'] })
      await wrapper.find('[data-testid="base-models-retry-button"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-testid="base-models-fetch-error"]').exists()).toBe(false)
    })
  })


  describe('recency ordering (S-190)', () => {
    it('lists training runs newest first, undated runs last, and filtering keeps that order', async () => {
      mockGetCheckpointTrainingRuns.mockResolvedValue([
  {
    id: 'r-old',
    name: 'run-old',
    checkpoint_count: 1,
    kind: 'checkpoint',
    has_samples: true,
    checkpoints: [{ filename: 'run-old.safetensors', step_number: -1, has_samples: true }],
    modified_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'r-none',
    name: 'run-none',
    checkpoint_count: 1,
    kind: 'checkpoint',
    has_samples: true,
    checkpoints: [{ filename: 'run-none.safetensors', step_number: -1, has_samples: true }],
  },
  {
    id: 'r-new',
    name: 'run-new',
    checkpoint_count: 1,
    kind: 'checkpoint',
    has_samples: true,
    checkpoints: [{ filename: 'run-new.safetensors', step_number: -1, has_samples: true }],
    modified_at: '2026-03-01T00:00:00Z',
  },
  {
    id: 'r-mid',
    name: 'run-mid',
    checkpoint_count: 1,
    kind: 'checkpoint',
    has_samples: true,
    checkpoints: [{ filename: 'run-mid.safetensors', step_number: -1, has_samples: true }],
    modified_at: '2026-02-01T00:00:00Z',
  },
]
      )
      const wrapper = mount(JobLaunchDialog, {
        props: { show: true },
        global: { stubs: { Teleport: true } },
      })
      await flushPromises()

      const runSelect = wrapper.find('[data-testid="training-run-select"]').findComponent(NSelect)
      const options = runSelect.props('options') as { label: string }[]
      expect(options.map((o) => o.label)).toEqual(['run-new', 'run-mid', 'run-old', 'run-none'])
      // Typing a filter narrows the list but never reorders it.
      expect(options.filter((o) => o.label.includes('run-n')).map((o) => o.label)).toEqual(['run-new', 'run-none'])
    })
  })
})
