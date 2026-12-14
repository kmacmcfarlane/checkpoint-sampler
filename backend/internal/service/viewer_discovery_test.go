package service_test

import (
	"fmt"
	"io"
	"os"
	"time"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	"github.com/sirupsen/logrus"

	"github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/service"
)

// fakeViewerFS implements service.ViewerFileSystem for testing.
type fakeViewerFS struct {
	subdirs  map[string][]string  // dir path → list of subdirectory names
	errs     map[string]error     // dir path → error to return
	modTimes map[string]time.Time // path → mtime
}

func newFakeViewerFS() *fakeViewerFS {
	return &fakeViewerFS{
		subdirs:  make(map[string][]string),
		errs:     make(map[string]error),
		modTimes: make(map[string]time.Time),
	}
}

func (f *fakeViewerFS) ListSubdirectories(root string) ([]string, error) {
	if err, ok := f.errs[root]; ok {
		return nil, err
	}
	return f.subdirs[root], nil
}

func (f *fakeViewerFS) ModTime(path string) (time.Time, error) {
	if t, ok := f.modTimes[path]; ok {
		return t, nil
	}
	return time.Time{}, os.ErrNotExist
}

func (f *fakeViewerFS) DirectoryExists(path string) bool {
	_, ok := f.subdirs[path]
	return ok
}

var _ = Describe("ViewerDiscoveryService", func() {
	var (
		fs     *fakeViewerFS
		svc    *service.ViewerDiscoveryService
		logger *logrus.Logger
	)

	BeforeEach(func() {
		fs = newFakeViewerFS()
		logger = logrus.New()
		logger.SetOutput(io.Discard)
	})

	Describe("DiscoverViewable", func() {
		// S-190: ModifiedAt is the newest checkpoint sample directory mtime per run.
		DescribeTable("modified_at for viewer-discovered runs",
			func(layout map[string][]string, mtimes map[string]time.Time, runName string, expected time.Time) {
				for k, v := range layout {
					fs.subdirs[k] = v
				}
				for k, v := range mtimes {
					fs.modTimes[k] = v
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				var found bool
				for _, r := range runs {
					if r.Name == runName {
						found = true
						Expect(r.ModifiedAt.Equal(expected)).To(BeTrue(), "got %v want %v", r.ModifiedAt, expected)
					}
				}
				Expect(found).To(BeTrue())
			},
			Entry("legacy root: newest of the checkpoint dirs",
				map[string][]string{"/samples": {"m-step00000100.safetensors", "m-step00000200.safetensors"}},
				map[string]time.Time{
					"/samples/m-step00000100.safetensors": time.Unix(1000, 0),
					"/samples/m-step00000200.safetensors": time.Unix(3000, 0),
				}, "m", time.Unix(3000, 0)),
			Entry("new layout: study checkpoint dirs",
				map[string][]string{
					"/samples":           {"run"},
					"/samples/run":       {"study"},
					"/samples/run/study": {"m-step00000100.safetensors", "m-step00000200.safetensors"},
				},
				map[string]time.Time{
					"/samples/run/study/m-step00000100.safetensors": time.Unix(5000, 0),
					"/samples/run/study/m-step00000200.safetensors": time.Unix(4000, 0),
				}, "run/study/m", time.Unix(5000, 0)),
			Entry("unknown mtime leaves zero value",
				map[string][]string{"/samples": {"m.safetensors"}},
				map[string]time.Time{}, "m", time.Time{}),
		)

		// AC1: Scanner discovers viewable content from sample output directories
		Context("legacy (root-level) checkpoint directories", func() {
			It("discovers training runs from .safetensors directories at root of sample_dir", func() {
				fs.subdirs["/samples"] = []string{
					"model-step00001000.safetensors",
					"model-step00002000.safetensors",
					"model.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].Name).To(Equal("model"))
				Expect(runs[0].Checkpoints).To(HaveLen(3))
				Expect(runs[0].HasSamples).To(BeTrue())
			})

			It("creates separate training runs for different base names", func() {
				fs.subdirs["/samples"] = []string{
					"model-a-step00001000.safetensors",
					"model-b.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(2))
				Expect(runs[0].Name).To(Equal("model-a"))
				Expect(runs[1].Name).To(Equal("model-b"))
			})
		})

		// AC2: Training runs for the viewer are derived from the directory structure under sample_dir
		Context("study-scoped checkpoint directories", func() {
			It("discovers training runs under study subdirectories", func() {
				fs.subdirs["/samples"] = []string{"my-study"}
				fs.subdirs["/samples/my-study"] = []string{
					"model-step00001000.safetensors",
					"model-step00002000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].Name).To(Equal("my-study/model"))
				Expect(runs[0].Checkpoints).To(HaveLen(2))
				Expect(runs[0].HasSamples).To(BeTrue())
			})

			It("handles multiple studies with different training runs", func() {
				fs.subdirs["/samples"] = []string{"study-a", "study-b"}
				fs.subdirs["/samples/study-a"] = []string{
					"model-x.safetensors",
				}
				fs.subdirs["/samples/study-b"] = []string{
					"model-y.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(2))
				Expect(runs[0].Name).To(Equal("study-a/model-x"))
				Expect(runs[1].Name).To(Equal("study-b/model-y"))
			})

			It("groups checkpoints within a study into the same training run", func() {
				fs.subdirs["/samples"] = []string{"my-study"}
				fs.subdirs["/samples/my-study"] = []string{
					"model-step00001000.safetensors",
					"model-step00002000.safetensors",
					"model.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].Name).To(Equal("my-study/model"))
				Expect(runs[0].Checkpoints).To(HaveLen(3))
			})
		})

		Context("mixed legacy and study directories", func() {
			It("discovers both legacy and study-scoped training runs", func() {
				fs.subdirs["/samples"] = []string{
					"legacy-model.safetensors",
					"my-study",
				}
				fs.subdirs["/samples/my-study"] = []string{
					"study-model.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(2))
				Expect(runs[0].Name).To(Equal("legacy-model"))
				Expect(runs[1].Name).To(Equal("my-study/study-model"))
			})
		})

		Context("step number extraction and ordering", func() {
			It("extracts step numbers and sorts checkpoints correctly", func() {
				fs.subdirs["/samples"] = []string{
					"model.safetensors",
					"model-step00005000.safetensors",
					"model-step00001000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				cps := runs[0].Checkpoints
				Expect(cps).To(HaveLen(3))
				Expect(cps[0].StepNumber).To(Equal(1000))
				Expect(cps[1].StepNumber).To(Equal(5000))
				// Final checkpoint gets max step (5000) when detectable
				Expect(cps[2].StepNumber).To(Equal(5000))
			})

			It("extracts epoch suffix correctly", func() {
				fs.subdirs["/samples"] = []string{
					"model-000104.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs[0].Checkpoints[0].StepNumber).To(Equal(104))
			})
		})

		Context("all checkpoints always have samples", func() {
			It("sets HasSamples=true on all checkpoints", func() {
				fs.subdirs["/samples"] = []string{
					"model-step00001000.safetensors",
					"model-step00002000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				for _, cp := range runs[0].Checkpoints {
					Expect(cp.HasSamples).To(BeTrue(), "checkpoint %s should have HasSamples=true", cp.Filename)
				}
			})

			It("sets HasSamples=true on training run", func() {
				fs.subdirs["/samples"] = []string{
					"model.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs[0].HasSamples).To(BeTrue())
			})
		})

		Context("empty directories", func() {
			It("returns empty results when sample_dir has no subdirectories", func() {
				fs.subdirs["/samples"] = []string{}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(BeEmpty())
			})

			It("returns empty results when study has no checkpoint directories", func() {
				fs.subdirs["/samples"] = []string{"empty-study"}
				fs.subdirs["/samples/empty-study"] = []string{}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(BeEmpty())
			})
		})

		Context("deterministic ordering", func() {
			It("returns training runs sorted by name", func() {
				fs.subdirs["/samples"] = []string{
					"zeta.safetensors",
					"alpha.safetensors",
					"middle.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(3))
				Expect(runs[0].Name).To(Equal("alpha"))
				Expect(runs[1].Name).To(Equal("middle"))
				Expect(runs[2].Name).To(Equal("zeta"))
			})
		})

		Context("error handling", func() {
			It("returns error when listing sample_dir fails", func() {
				fs.errs["/samples"] = fmt.Errorf("permission denied")
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				_, err := svc.DiscoverViewable()

				Expect(err).To(HaveOccurred())
				Expect(err.Error()).To(ContainSubstring("permission denied"))
			})

			It("returns error when listing study directory fails", func() {
				fs.subdirs["/samples"] = []string{"broken-study"}
				fs.errs["/samples/broken-study"] = fmt.Errorf("io error")
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				_, err := svc.DiscoverViewable()

				Expect(err).To(HaveOccurred())
				Expect(err.Error()).To(ContainSubstring("io error"))
			})
		})

		Context("ignores non-checkpoint directories within studies", func() {
			It("skips non-.safetensors directories inside study directories", func() {
				fs.subdirs["/samples"] = []string{"my-study"}
				fs.subdirs["/samples/my-study"] = []string{
					"model.safetensors",
					"some-other-dir", // not a checkpoint dir
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].Checkpoints).To(HaveLen(1))
			})
		})

		// B-078: New per-training-run layout: {training_run}/{study_id}/{checkpoint}/
		Context("new per-training-run layout", func() {
			It("discovers training runs from 3-level hierarchy", func() {
				// New layout: sample_dir/my-model/study-abc/checkpoint.safetensors/
				fs.subdirs["/samples"] = []string{"my-model"}
				fs.subdirs["/samples/my-model"] = []string{"study-abc"}
				fs.subdirs["/samples/my-model/study-abc"] = []string{
					"my-model-step00001000.safetensors",
					"my-model-step00002000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				// Run name includes the study output dir prefix
				Expect(runs[0].Name).To(Equal("my-model/study-abc/my-model"))
				Expect(runs[0].Checkpoints).To(HaveLen(2))
				Expect(runs[0].HasSamples).To(BeTrue())
			})

			It("groups checkpoints from the same training_run/study_id pair into one run", func() {
				fs.subdirs["/samples"] = []string{"my-model"}
				fs.subdirs["/samples/my-model"] = []string{"study-abc"}
				fs.subdirs["/samples/my-model/study-abc"] = []string{
					"my-model-step00001000.safetensors",
					"my-model-step00002000.safetensors",
					"my-model.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].Name).To(Equal("my-model/study-abc/my-model"))
				Expect(runs[0].Checkpoints).To(HaveLen(3))
			})

			It("creates separate runs for the same training run with different study ids", func() {
				fs.subdirs["/samples"] = []string{"my-model"}
				fs.subdirs["/samples/my-model"] = []string{"study-abc", "study-xyz"}
				fs.subdirs["/samples/my-model/study-abc"] = []string{
					"my-model-step00001000.safetensors",
				}
				fs.subdirs["/samples/my-model/study-xyz"] = []string{
					"my-model-step00002000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(2))
				Expect(runs[0].Name).To(Equal("my-model/study-abc/my-model"))
				Expect(runs[1].Name).To(Equal("my-model/study-xyz/my-model"))
			})

			It("creates separate runs for different training runs with same study id", func() {
				fs.subdirs["/samples"] = []string{"model-a", "model-b"}
				fs.subdirs["/samples/model-a"] = []string{"study-abc"}
				fs.subdirs["/samples/model-b"] = []string{"study-abc"}
				fs.subdirs["/samples/model-a/study-abc"] = []string{
					"model-a-step00001000.safetensors",
				}
				fs.subdirs["/samples/model-b/study-abc"] = []string{
					"model-b-step00001000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(2))
				Expect(runs[0].Name).To(Equal("model-a/study-abc/model-a"))
				Expect(runs[1].Name).To(Equal("model-b/study-abc/model-b"))
			})

			It("returns StudyNameForRun result that scopes to training_run/study_id", func() {
				fs.subdirs["/samples"] = []string{"my-model"}
				fs.subdirs["/samples/my-model"] = []string{"study-abc"}
				fs.subdirs["/samples/my-model/study-abc"] = []string{
					"my-model-step00001000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()
				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))

				// StudyNameForRun should return "my-model/study-abc" for the run "my-model/study-abc/my-model"
				studyOutputDir := service.StudyNameForRun(runs[0].Name)
				Expect(studyOutputDir).To(Equal("my-model/study-abc"))
			})

			It("handles empty study_id directories gracefully", func() {
				fs.subdirs["/samples"] = []string{"my-model"}
				fs.subdirs["/samples/my-model"] = []string{"empty-study-id"}
				fs.subdirs["/samples/my-model/empty-study-id"] = []string{}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(BeEmpty())
			})

			It("returns error when listing level-2 directory fails", func() {
				fs.subdirs["/samples"] = []string{"my-model"}
				fs.subdirs["/samples/my-model"] = []string{"broken-study-id"}
				fs.errs["/samples/my-model/broken-study-id"] = fmt.Errorf("level-2 io error")
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				_, err := svc.DiscoverViewable()

				Expect(err).To(HaveOccurred())
				Expect(err.Error()).To(ContainSubstring("level-2 io error"))
			})

			It("handles demo dataset layout (demo-model/demo-study/checkpoint/)", func() {
				fs.subdirs["/samples"] = []string{"demo-model"}
				fs.subdirs["/samples/demo-model"] = []string{"demo-study"}
				fs.subdirs["/samples/demo-model/demo-study"] = []string{
					"demo-model-step00001000.safetensors",
					"demo-model-step00002000.safetensors",
					"demo-model-step00003000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].Name).To(Equal("demo-model/demo-study/demo-model"))
				Expect(runs[0].Checkpoints).To(HaveLen(3))
				// StudyNameForRun returns "demo-model/demo-study" for validation scoping
				Expect(service.StudyNameForRun(runs[0].Name)).To(Equal("demo-model/demo-study"))
			})

			// B-176: the slash-sanitized fixture seeds
			// {sampleDir}/test-run_my-model/{study}/{checkpoint}/. Verify a run
			// whose name includes the sanitized directory "test-run_my-model" is
			// surfaced from this nested-study layout (the exact scenario the
			// slash-sanitization.spec.ts E2E asserts). This proves the discovery
			// logic itself is correct — the E2E flake was a stale-snapshot race
			// on the reset endpoint, not a discovery-path bug.
			It("surfaces a run for the slash-sanitized fixture layout", func() {
				fs.subdirs["/samples"] = []string{"test-run_my-model"}
				fs.subdirs["/samples/test-run_my-model"] = []string{"E2E Slash Fixture Study"}
				fs.subdirs["/samples/test-run_my-model/E2E Slash Fixture Study"] = []string{
					"my-model-step00001000.safetensors",
					"my-model-step00002000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].Name).To(ContainSubstring("test-run_my-model"))
				Expect(runs[0].Name).To(Equal("test-run_my-model/E2E Slash Fixture Study/my-model"))
				Expect(runs[0].Checkpoints).To(HaveLen(2))
				// The raw slash name must NOT appear as a discovered run.
				Expect(runs[0].Name).NotTo(ContainSubstring("test-run/my-model"))
			})
		})

		// S-147: LoRA layout: {training_run}/{study}/{base_model_name}/{checkpoint.safetensors}/
		Context("LoRA per-training-run layout with base model directory", func() {
			It("discovers training runs from 4-level LoRA hierarchy", func() {
				// LoRA layout: sample_dir/my-lora/study-abc/sd15/my-lora-step00001000.safetensors/
				fs.subdirs["/samples"] = []string{"my-lora"}
				fs.subdirs["/samples/my-lora"] = []string{"study-abc"}
				fs.subdirs["/samples/my-lora/study-abc"] = []string{"sd15"}
				fs.subdirs["/samples/my-lora/study-abc/sd15"] = []string{
					"my-lora-step00001000.safetensors",
					"my-lora-step00002000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].Name).To(Equal("my-lora/study-abc/sd15/my-lora"))
				Expect(runs[0].Checkpoints).To(HaveLen(2))
				Expect(runs[0].HasSamples).To(BeTrue())
				Expect(runs[0].TrainingRunDir).To(Equal("my-lora"))
				Expect(runs[0].StudyLabel).To(Equal("study-abc"))
				Expect(runs[0].StudyOutputDir).To(Equal("my-lora/study-abc/sd15"))
			})

			// S-188: the __base__ pseudo-checkpoint joins every run of its study.
			It("attaches the base-model pseudo-checkpoint to the runs of its study, sorted first", func() {
				fs.subdirs["/samples"] = []string{"my-lora"}
				fs.subdirs["/samples/my-lora"] = []string{"study-abc"}
				fs.subdirs["/samples/my-lora/study-abc"] = []string{"sd15"}
				fs.subdirs["/samples/my-lora/study-abc/sd15"] = []string{
					"my-lora-step00001000.safetensors",
					"__base__.safetensors",
					"my-lora-step00002000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].Name).To(Equal("my-lora/study-abc/sd15/my-lora"))
				Expect(runs[0].Checkpoints).To(HaveLen(3))
				Expect(runs[0].Checkpoints[0].Filename).To(Equal("__base__.safetensors"))
				Expect(runs[0].Checkpoints[1].StepNumber).To(Equal(1000))
				Expect(runs[0].Checkpoints[2].StepNumber).To(Equal(2000))
			})

			It("does not turn a base-only folder into a run, and leaves other base models alone", func() {
				fs.subdirs["/samples"] = []string{"my-lora"}
				fs.subdirs["/samples/my-lora"] = []string{"study-abc"}
				fs.subdirs["/samples/my-lora/study-abc"] = []string{"sd15", "sdxl"}
				fs.subdirs["/samples/my-lora/study-abc/sd15"] = []string{"__base__.safetensors"}
				fs.subdirs["/samples/my-lora/study-abc/sdxl"] = []string{"my-lora-step00001000.safetensors"}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].StudyOutputDir).To(Equal("my-lora/study-abc/sdxl"))
				Expect(runs[0].Checkpoints).To(HaveLen(1))
			})

			It("handles multiple base models under the same study", func() {
				fs.subdirs["/samples"] = []string{"my-lora"}
				fs.subdirs["/samples/my-lora"] = []string{"study-abc"}
				fs.subdirs["/samples/my-lora/study-abc"] = []string{"sd15", "sdxl"}
				fs.subdirs["/samples/my-lora/study-abc/sd15"] = []string{
					"my-lora-step00001000.safetensors",
				}
				fs.subdirs["/samples/my-lora/study-abc/sdxl"] = []string{
					"my-lora-step00001000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(2))
				Expect(runs[0].Name).To(Equal("my-lora/study-abc/sd15/my-lora"))
				Expect(runs[0].StudyOutputDir).To(Equal("my-lora/study-abc/sd15"))
				Expect(runs[1].Name).To(Equal("my-lora/study-abc/sdxl/my-lora"))
				Expect(runs[1].StudyOutputDir).To(Equal("my-lora/study-abc/sdxl"))
			})

			It("handles mixed LoRA and non-LoRA checkpoints under the same study", func() {
				// A study dir can contain both checkpoint dirs (non-LoRA) and base model dirs (LoRA)
				fs.subdirs["/samples"] = []string{"my-run"}
				fs.subdirs["/samples/my-run"] = []string{"study-abc"}
				fs.subdirs["/samples/my-run/study-abc"] = []string{
					"my-run-step00001000.safetensors", // non-LoRA checkpoint
					"sd15",                            // LoRA base model dir
				}
				fs.subdirs["/samples/my-run/study-abc/sd15"] = []string{
					"lora-step00001000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(2))
				// Non-LoRA run
				Expect(runs[0].Name).To(Equal("my-run/study-abc/my-run"))
				Expect(runs[0].StudyOutputDir).To(Equal("my-run/study-abc"))
				// LoRA run
				Expect(runs[1].Name).To(Equal("my-run/study-abc/sd15/lora"))
				Expect(runs[1].StudyOutputDir).To(Equal("my-run/study-abc/sd15"))
			})

			It("returns StudyNameForRun that scopes to training_run/study/base_model for LoRA", func() {
				fs.subdirs["/samples"] = []string{"my-lora"}
				fs.subdirs["/samples/my-lora"] = []string{"study-abc"}
				fs.subdirs["/samples/my-lora/study-abc"] = []string{"sd15"}
				fs.subdirs["/samples/my-lora/study-abc/sd15"] = []string{
					"my-lora-step00001000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()
				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))

				// StudyNameForRun returns "my-lora/study-abc/sd15" for LoRA runs
				studyOutputDir := service.StudyNameForRun(runs[0].Name)
				Expect(studyOutputDir).To(Equal("my-lora/study-abc/sd15"))
			})

			It("handles empty base model directory gracefully", func() {
				fs.subdirs["/samples"] = []string{"my-lora"}
				fs.subdirs["/samples/my-lora"] = []string{"study-abc"}
				fs.subdirs["/samples/my-lora/study-abc"] = []string{"empty-base-model"}
				fs.subdirs["/samples/my-lora/study-abc/empty-base-model"] = []string{}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(BeEmpty())
			})

			It("returns error when listing level-3 directory fails", func() {
				fs.subdirs["/samples"] = []string{"my-lora"}
				fs.subdirs["/samples/my-lora"] = []string{"study-abc"}
				fs.subdirs["/samples/my-lora/study-abc"] = []string{"broken-base-model"}
				fs.errs["/samples/my-lora/study-abc/broken-base-model"] = fmt.Errorf("level-3 io error")
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				_, err := svc.DiscoverViewable()

				Expect(err).To(HaveOccurred())
				Expect(err.Error()).To(ContainSubstring("level-3 io error"))
			})

			It("extracts base_model_name from realistic path (filename sans extension)", func() {
				// Realistic: base model "v1-5-pruned-emaonly" from v1-5-pruned-emaonly.safetensors
				fs.subdirs["/samples"] = []string{"my-lora"}
				fs.subdirs["/samples/my-lora"] = []string{"study-abc"}
				fs.subdirs["/samples/my-lora/study-abc"] = []string{"v1-5-pruned-emaonly"}
				fs.subdirs["/samples/my-lora/study-abc/v1-5-pruned-emaonly"] = []string{
					"my-lora-step00001000.safetensors",
				}
				svc = service.NewViewerDiscoveryService(fs, "/samples", logger)

				runs, err := svc.DiscoverViewable()

				Expect(err).NotTo(HaveOccurred())
				Expect(runs).To(HaveLen(1))
				Expect(runs[0].Name).To(Equal("my-lora/study-abc/v1-5-pruned-emaonly/my-lora"))
				Expect(runs[0].StudyOutputDir).To(Equal("my-lora/study-abc/v1-5-pruned-emaonly"))
			})
		})
	})

	Describe("StudyNameForRun", func() {
		It("returns the study prefix for a legacy study-scoped run", func() {
			Expect(service.StudyNameForRun("my-study/model")).To(Equal("my-study"))
		})

		It("returns empty string for a legacy run", func() {
			Expect(service.StudyNameForRun("model")).To(Equal(""))
		})

		It("returns training_run/study_id for new 3-level layout", func() {
			Expect(service.StudyNameForRun("my-model/study-abc/my-model")).To(Equal("my-model/study-abc"))
		})

		It("handles multiple path segments (general case)", func() {
			Expect(service.StudyNameForRun("a/b/c")).To(Equal("a/b"))
		})

		It("returns training_run/study/base_model for 4-level LoRA layout", func() {
			Expect(service.StudyNameForRun("my-lora/study-abc/sd15/my-lora")).To(Equal("my-lora/study-abc/sd15"))
		})
	})
})
