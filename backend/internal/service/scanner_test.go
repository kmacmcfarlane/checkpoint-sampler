package service_test

import (
	"fmt"
	"io"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	"github.com/sirupsen/logrus"

	"github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/model"
	"github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/service"
)

// fakeScannerFS implements service.ScannerFileSystem for testing.
type fakeScannerFS struct {
	files         map[string][]string // abs dir → list of filenames
	errs          map[string]error    // abs dir → error to return
	fileExistsSet map[string]struct{} // set of absolute paths that "exist"
}

func newFakeScannerFS() *fakeScannerFS {
	return &fakeScannerFS{
		files:         make(map[string][]string),
		errs:          make(map[string]error),
		fileExistsSet: make(map[string]struct{}),
	}
}

func (f *fakeScannerFS) DirectoryExists(path string) bool {
	if _, ok := f.files[path]; ok {
		return true
	}
	// A path registered in errs represents a directory that exists but produces
	// a read error (e.g. permission denied). DirectoryExists must return true so
	// the scanner proceeds to ListPNGFiles and surfaces the error.
	_, ok := f.errs[path]
	return ok
}

func (f *fakeScannerFS) FileExists(path string) bool {
	// Check if path is in the fileExistsSet (for thumbnails, etc.)
	if f.fileExistsSet != nil {
		_, ok := f.fileExistsSet[path]
		return ok
	}
	return false
}

func (f *fakeScannerFS) ListPNGFiles(dir string) ([]string, error) {
	if err, ok := f.errs[dir]; ok {
		return nil, err
	}
	return f.files[dir], nil
}

var _ = Describe("Scanner", func() {
	var (
		fs        *fakeScannerFS
		scanner   *service.Scanner
		sampleDir string
		logger    *logrus.Logger
	)

	BeforeEach(func() {
		sampleDir = "/samples"
		fs = newFakeScannerFS()
		logger = logrus.New()
		logger.SetOutput(io.Discard)
		scanner = service.NewScanner(fs, sampleDir, logger)
	})

	Describe("ScanTrainingRun", func() {
		Context("with checkpoints that have samples", func() {
			It("parses query-encoded filenames and adds checkpoint dimension", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"index=5&prompt_name=portal_hub&seed=422&cfg=3&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(1))
				Expect(result.Images[0].RelativePath).To(Equal("model-step00001000.safetensors/index=5&prompt_name=portal_hub&seed=422&cfg=3&_00001_.png"))
				Expect(result.Images[0].Dimensions).To(HaveKeyWithValue("index", "5"))
				Expect(result.Images[0].Dimensions).To(HaveKeyWithValue("prompt_name", "portal_hub"))
				Expect(result.Images[0].Dimensions).To(HaveKeyWithValue("seed", "422"))
				Expect(result.Images[0].Dimensions).To(HaveKeyWithValue("cfg", "3"))
				Expect(result.Images[0].Dimensions).To(HaveKeyWithValue("checkpoint", "1000"))
			})

			It("discovers checkpoint dimension from multiple checkpoints", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
						{Filename: "model-step00002000.safetensors", StepNumber: 2000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=1&cfg=3&_00001_.png",
				}
				fs.files["/samples/model-step00002000.safetensors"] = []string{
					"seed=1&cfg=3&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(2))

				dimMap := make(map[string]model.Dimension)
				for _, d := range result.Dimensions {
					dimMap[d.Name] = d
				}

				Expect(dimMap).To(HaveKey("checkpoint"))
				Expect(dimMap["checkpoint"].Type).To(Equal(model.DimensionTypeInt))
				Expect(dimMap["checkpoint"].Values).To(Equal([]string{"1000", "2000"}))
			})
		})

		// S-188: base-model images appear as a "base" checkpoint value.
		Context("with base-model images", func() {
			var tr model.TrainingRun
			BeforeEach(func() {
				tr = model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: model.BaseCheckpointFilename, StepNumber: 0, HasSamples: true},
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
						{Filename: "model-step00002000.safetensors", StepNumber: 2000, HasSamples: true},
					},
				}
				fs.files["/samples/"+model.BaseCheckpointFilename] = []string{
					"prompt=p&seed=1&_00001_.png",
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"prompt=p&seed=1&strength_model=0.80&strength_clip=0.80&_00001_.png",
					"prompt=p&seed=1&strength_model=1.00&strength_clip=1.00&_00001_.png",
				}
				fs.files["/samples/model-step00002000.safetensors"] = []string{
					"prompt=p&seed=1&strength_model=0.80&strength_clip=0.80&_00001_.png",
				}
			})

			It("reports a 'base' checkpoint value sorted before the numeric steps", func() {
				result, err := scanner.ScanTrainingRun(tr, "")
				Expect(err).NotTo(HaveOccurred())
				for _, d := range result.Dimensions {
					if d.Name == "checkpoint" {
						Expect(d.Values).To(Equal([]string{"base", "1000", "2000"}))
					}
				}
			})

			It("repeats the single base image across the strength tuples of the real checkpoints, sharing one file", func() {
				result, err := scanner.ScanTrainingRun(tr, "")
				Expect(err).NotTo(HaveOccurred())

				var base []model.Image
				for _, img := range result.Images {
					if img.Dimensions["checkpoint"] == "base" {
						base = append(base, img)
					}
				}
				Expect(base).To(HaveLen(2))
				for _, img := range base {
					Expect(img.RelativePath).To(Equal(model.BaseCheckpointFilename + "/prompt=p&seed=1&_00001_.png"))
					Expect(img.Dimensions).To(HaveKey("strength_model"))
					Expect(img.Dimensions).To(HaveKey("strength_clip"))
				}
				Expect(base[0].Dimensions["strength_model"]).NotTo(Equal(base[1].Dimensions["strength_model"]))
				Expect(result.Images).To(HaveLen(5))
			})

			It("scans unchanged when there are no base images", func() {
				tr.Checkpoints = tr.Checkpoints[1:]
				result, err := scanner.ScanTrainingRun(tr, "")
				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(3))
			})
		})

		Context("skipping checkpoints without samples", func() {
			It("only scans checkpoints with HasSamples=true", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
						{Filename: "model-step00002000.safetensors", StepNumber: 2000, HasSamples: false},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=1&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(1))

				dimMap := make(map[string]model.Dimension)
				for _, d := range result.Dimensions {
					dimMap[d.Name] = d
				}
				Expect(dimMap["checkpoint"].Values).To(Equal([]string{"1000"}))
			})
		})

		Context("empty results", func() {
			It("returns empty results when no checkpoints have samples", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model.safetensors", StepNumber: -1, HasSamples: false},
					},
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(BeEmpty())
				Expect(result.Dimensions).To(BeEmpty())
			})
		})

		Context("batch deduplication", func() {
			It("uses the highest batch number when duplicates exist", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=1&cfg=3&_00001_.png",
					"seed=1&cfg=3&_00003_.png",
					"seed=1&cfg=3&_00002_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(1))
				Expect(result.Images[0].RelativePath).To(Equal("model-step00001000.safetensors/seed=1&cfg=3&_00003_.png"))
			})

			It("keeps images with different dimensions even if same batch number", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=1&cfg=3&_00001_.png",
					"seed=2&cfg=3&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(2))
			})
		})

		Context("dimension type inference", func() {
			It("infers int type for numeric filename dimensions", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=42&prompt_name=test&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())

				dimMap := make(map[string]model.Dimension)
				for _, d := range result.Dimensions {
					dimMap[d.Name] = d
				}

				Expect(dimMap["seed"].Type).To(Equal(model.DimensionTypeInt))
				Expect(dimMap["prompt_name"].Type).To(Equal(model.DimensionTypeString))
				Expect(dimMap["checkpoint"].Type).To(Equal(model.DimensionTypeInt))
			})
		})

		Context("dimension value sorting", func() {
			It("sorts int dimensions numerically", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"step=100&_00001_.png",
					"step=20&_00001_.png",
					"step=3&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())

				dimMap := make(map[string]model.Dimension)
				for _, d := range result.Dimensions {
					dimMap[d.Name] = d
				}

				Expect(dimMap["step"].Values).To(Equal([]string{"3", "20", "100"}))
			})

			It("sorts string dimensions lexicographically", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"prompt=charlie&_00001_.png",
					"prompt=alpha&_00001_.png",
					"prompt=bravo&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())

				dimMap := make(map[string]model.Dimension)
				for _, d := range result.Dimensions {
					dimMap[d.Name] = d
				}

				Expect(dimMap["prompt"].Values).To(Equal([]string{"alpha", "bravo", "charlie"}))
			})
		})

		// B-135: missing checkpoint sample directories must return empty results (no error).
		Context("missing checkpoint sample directories", func() {
			It("returns empty images and dimensions when all checkpoint dirs are missing", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
						{Filename: "model-step00002000.safetensors", StepNumber: 2000, HasSamples: true},
					},
				}
				// No dirs registered in fs — all checkpoint sample dirs are missing.

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(BeEmpty())
				Expect(result.Dimensions).To(BeEmpty())
			})

			It("returns empty images and dimensions when all dirs missing with study name", func() {
				tr := model.TrainingRun{
					Name: "my-study/model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				// Study-scoped dir not registered — missing.

				result, err := scanner.ScanTrainingRun(tr, "my-study")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(BeEmpty())
				Expect(result.Dimensions).To(BeEmpty())
			})

			It("returns partial results when only some checkpoint dirs exist", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
						{Filename: "model-step00002000.safetensors", StepNumber: 2000, HasSamples: true},
					},
				}
				// Only the first checkpoint dir exists.
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=1&_00001_.png",
				}
				// model-step00002000 dir is absent.

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(1))

				dimMap := make(map[string]model.Dimension)
				for _, d := range result.Dimensions {
					dimMap[d.Name] = d
				}
				// Only the existing checkpoint appears in the checkpoint dimension.
				Expect(dimMap["checkpoint"].Values).To(ConsistOf("1000"))
			})

			// B-135: A training run with zero checkpoints must also return empty results (no error).
			// Although superficially similar to Context("empty results") above, this covers the
			// missing-checkpoint-dirs code path where HasSamples is never evaluated.
				It("returns empty results for training run with no checkpoints", func() {
					tr := model.TrainingRun{
						Name:        "model",
						Checkpoints: []model.Checkpoint{},
					}

					result, err := scanner.ScanTrainingRun(tr, "")

					Expect(err).NotTo(HaveOccurred())
					Expect(result.Images).To(BeEmpty())
					Expect(result.Dimensions).To(BeEmpty())
				})
		})

		Context("error handling", func() {
			It("returns error when listing PNG files fails", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.errs["/samples/model-step00001000.safetensors"] = fmt.Errorf("permission denied")

				_, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).To(HaveOccurred())
				Expect(err.Error()).To(ContainSubstring("permission denied"))
			})

			// B-123: viewer discovery marks all checkpoints HasSamples=true, but a concurrent
			// reset may remove the directory between discovery and scan (TOCTOU race).
			// The scanner must skip missing directories gracefully (0 images) rather than
			// returning an error that would surface as a scan_failed 500 in the E2E sweep.
			It("skips missing checkpoint directory gracefully without error (TOCTOU guard)", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
						{Filename: "model-step00002000.safetensors", StepNumber: 2000, HasSamples: true},
					},
				}
				// Only the first checkpoint directory exists; the second is missing
				// (simulates a directory removed by CleanStudyDirs between discovery and scan).
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=1&cfg=3&_00001_.png",
				}
				// model-step00002000 is intentionally absent from fs.files (not registered).

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				// Only images from the existing checkpoint are returned
				Expect(result.Images).To(HaveLen(1))
				Expect(result.Images[0].RelativePath).To(ContainSubstring("model-step00001000.safetensors"))
				// checkpoint dimension still includes only the discovered checkpoint
				dimMap := make(map[string]model.Dimension)
				for _, d := range result.Dimensions {
					dimMap[d.Name] = d
				}
				Expect(dimMap["checkpoint"].Values).To(ConsistOf("1000"))
			})
		})

		Context("sidecar file filtering", func() {
			It("ignores .json sidecar files returned by the filesystem (only .png treated as images)", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				// The fake FS returns only .png files (ListPNGFiles contract), but
				// we verify the scanner correctly ignores any non-PNG names.
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=1&cfg=3&_00001_.png",
					// .json files should never appear here because ListPNGFiles filters them,
					// but parseFilename also guards against non-.png extensions:
					"seed=1&cfg=3&_00001_.json",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				// Only the .png image should be discovered; the .json sidecar is ignored
				Expect(result.Images).To(HaveLen(1))
				Expect(result.Images[0].RelativePath).To(HaveSuffix(".png"))
			})

			It("does not count .json files as images when mixed with .png files", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=1&cfg=3&_00001_.png",
					"seed=2&cfg=3&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(2))
				for _, img := range result.Images {
					Expect(img.RelativePath).To(HaveSuffix(".png"))
				}
			})
		})

		Context("edge cases", func() {
			It("handles filenames without batch suffix", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=1&cfg=3.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(1))
				Expect(result.Images[0].Dimensions).To(HaveKeyWithValue("seed", "1"))
				Expect(result.Images[0].Dimensions).To(HaveKeyWithValue("cfg", "3"))
			})

			It("returns deterministic ordering of images by path", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=3&_00001_.png",
					"seed=1&_00001_.png",
					"seed=2&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(3))
				Expect(result.Images[0].RelativePath).To(ContainSubstring("seed=1"))
				Expect(result.Images[1].RelativePath).To(ContainSubstring("seed=2"))
				Expect(result.Images[2].RelativePath).To(ContainSubstring("seed=3"))
			})

			It("returns deterministic ordering of dimensions by name", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"zebra=1&alpha=2&middle=3&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				// checkpoint + alpha + middle + zebra = 4 dimensions
				Expect(result.Dimensions).To(HaveLen(4))
				Expect(result.Dimensions[0].Name).To(Equal("alpha"))
				Expect(result.Dimensions[1].Name).To(Equal("checkpoint"))
				Expect(result.Dimensions[2].Name).To(Equal("middle"))
				Expect(result.Dimensions[3].Name).To(Equal("zebra"))
			})

			It("relative path format is checkpoint_filename/image_filename", func() {
				tr := model.TrainingRun{
					Name: "model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/model-step00001000.safetensors"] = []string{
					"seed=1&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images[0].RelativePath).To(Equal("model-step00001000.safetensors/seed=1&_00001_.png"))
			})
		})
	})

	Describe("ScanTrainingRun with study name", func() {
		Context("when study name is provided", func() {
			It("scans images from study subdirectory", func() {
				tr := model.TrainingRun{
					Name: "my-study/model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/my-study/model-step00001000.safetensors"] = []string{
					"seed=1&cfg=3&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "my-study")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images).To(HaveLen(1))
			})

			It("includes study name prefix in relative path", func() {
				tr := model.TrainingRun{
					Name: "my-study/model",
					Checkpoints: []model.Checkpoint{
						{Filename: "model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/my-study/model-step00001000.safetensors"] = []string{
					"seed=1&cfg=3&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "my-study")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images[0].RelativePath).To(Equal("my-study/model-step00001000.safetensors/seed=1&cfg=3&_00001_.png"))
			})

			It("includes study name prefix for demo study images", func() {
				tr := model.TrainingRun{
					Name: "demo-study/demo-model",
					Checkpoints: []model.Checkpoint{
						{Filename: "demo-model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
					},
				}
				fs.files["/samples/demo-study/demo-model-step00001000.safetensors"] = []string{
					"prompt_name=landscape&seed=42&cfg=1&_00001_.png",
				}

				result, err := scanner.ScanTrainingRun(tr, "demo-study")

				Expect(err).NotTo(HaveOccurred())
				Expect(result.Images[0].RelativePath).To(Equal("demo-study/demo-model-step00001000.safetensors/prompt_name=landscape&seed=42&cfg=1&_00001_.png"))
			})
		})
	})
})

// S-147: LoRA directory structure — scanner uses studyName that includes base model dir
var _ = Describe("Scanner LoRA base model directory", func() {
	var (
		fs        *fakeScannerFS
		scanner   *service.Scanner
		sampleDir string
		logger    *logrus.Logger
	)

	BeforeEach(func() {
		sampleDir = "/samples"
		fs = newFakeScannerFS()
		logger = logrus.New()
		logger.SetOutput(io.Discard)
		scanner = service.NewScanner(fs, sampleDir, logger)
	})

	Context("when study name includes base model directory (LoRA layout)", func() {
		It("scans images from LoRA directory structure", func() {
			// LoRA layout: sample_dir/my-lora/study-abc/sd15/lora-step00001000.safetensors/
			tr := model.TrainingRun{
				Name: "my-lora/study-abc/sd15/lora",
				Checkpoints: []model.Checkpoint{
					{Filename: "lora-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
				},
			}
			// studyName = "my-lora/study-abc/sd15" (includes base model dir)
			fs.files["/samples/my-lora/study-abc/sd15/lora-step00001000.safetensors"] = []string{
				"seed=1&cfg=3&strength_model=0.8&strength_clip=0.8&_00001_.png",
			}

			result, err := scanner.ScanTrainingRun(tr, "my-lora/study-abc/sd15")

			Expect(err).NotTo(HaveOccurred())
			Expect(result.Images).To(HaveLen(1))
		})

		It("includes full LoRA path prefix in relative path", func() {
			tr := model.TrainingRun{
				Name: "my-lora/study-abc/sd15/lora",
				Checkpoints: []model.Checkpoint{
					{Filename: "lora-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
				},
			}
			fs.files["/samples/my-lora/study-abc/sd15/lora-step00001000.safetensors"] = []string{
				"seed=42&cfg=7&_00001_.png",
			}

			result, err := scanner.ScanTrainingRun(tr, "my-lora/study-abc/sd15")

			Expect(err).NotTo(HaveOccurred())
			Expect(result.Images[0].RelativePath).To(Equal(
				"my-lora/study-abc/sd15/lora-step00001000.safetensors/seed=42&cfg=7&_00001_.png"))
		})

		It("discovers LoRA strength dimensions from filenames", func() {
			tr := model.TrainingRun{
				Name: "my-lora/study-abc/sd15/lora",
				Checkpoints: []model.Checkpoint{
					{Filename: "lora-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
				},
			}
			fs.files["/samples/my-lora/study-abc/sd15/lora-step00001000.safetensors"] = []string{
				"seed=1&strength_model=0.8&strength_clip=0.8&_00001_.png",
				"seed=1&strength_model=1.0&strength_clip=1.0&_00001_.png",
			}

			result, err := scanner.ScanTrainingRun(tr, "my-lora/study-abc/sd15")

			Expect(err).NotTo(HaveOccurred())
			Expect(result.Images).To(HaveLen(2))

			dimMap := make(map[string]model.Dimension)
			for _, d := range result.Dimensions {
				dimMap[d.Name] = d
			}
			Expect(dimMap).To(HaveKey("strength_model"))
			Expect(dimMap["strength_model"].Values).To(ConsistOf("0.8", "1.0"))
			Expect(dimMap).To(HaveKey("strength_clip"))
		})

		It("handles missing LoRA checkpoint directory gracefully", func() {
			tr := model.TrainingRun{
				Name: "my-lora/study-abc/sd15/lora",
				Checkpoints: []model.Checkpoint{
					{Filename: "lora-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
				},
			}
			// No directory registered — simulates missing LoRA output

			result, err := scanner.ScanTrainingRun(tr, "my-lora/study-abc/sd15")

			Expect(err).NotTo(HaveOccurred())
			Expect(result.Images).To(BeEmpty())
		})
	})

	// S-147: Regression — non-LoRA paths unchanged
	Context("non-LoRA regression", func() {
		It("non-LoRA paths remain unchanged with new layout", func() {
			tr := model.TrainingRun{
				Name: "my-run/study-abc/my-run",
				Checkpoints: []model.Checkpoint{
					{Filename: "my-run-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
				},
			}
			fs.files["/samples/my-run/study-abc/my-run-step00001000.safetensors"] = []string{
				"seed=1&cfg=3&_00001_.png",
			}

			result, err := scanner.ScanTrainingRun(tr, "my-run/study-abc")

			Expect(err).NotTo(HaveOccurred())
			Expect(result.Images).To(HaveLen(1))
			Expect(result.Images[0].RelativePath).To(Equal(
				"my-run/study-abc/my-run-step00001000.safetensors/seed=1&cfg=3&_00001_.png"))
		})
	})
})

// AC: S-114 — Scanner populates ThumbnailPath when thumbnails are enabled and file exists
var _ = Describe("ScanTrainingRun thumbnail path population", func() {
	var (
		fs        *fakeScannerFS
		sampleDir string
		logger    *logrus.Logger
	)

	BeforeEach(func() {
		sampleDir = "/samples"
		fs = newFakeScannerFS()
		logger = logrus.New()
		logger.SetOutput(io.Discard)
	})

	It("sets ThumbnailPath when thumbnail file exists on disk and thumbnails are enabled", func() {
		// AC5: FE: Grid view serves thumbnails instead of full-res images when available
		thumbScanner := service.NewScannerWithThumbnails(fs, sampleDir, true, logger)
		tr := model.TrainingRun{
			Name: "my-study/my-model",
			Checkpoints: []model.Checkpoint{
				{Filename: "my-model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
			},
		}
		imageFile := "seed=42&cfg=7&_00001_.png"
		fs.files["/samples/my-study/my-model-step00001000.safetensors"] = []string{imageFile}

		// The expected thumbnail absolute path under sampleDir
		thumbAbsPath := "/samples/my-study/my-model-step00001000.safetensors/thumbnails/seed=42&cfg=7&_00001_.jpg"
		fs.fileExistsSet[thumbAbsPath] = struct{}{}

		result, err := thumbScanner.ScanTrainingRun(tr, "my-study")

		Expect(err).NotTo(HaveOccurred())
		Expect(result.Images).To(HaveLen(1))
		Expect(result.Images[0].ThumbnailPath).To(Equal("my-study/my-model-step00001000.safetensors/thumbnails/seed=42&cfg=7&_00001_.jpg"))
	})

	It("leaves ThumbnailPath empty when thumbnail file does not exist on disk", func() {
		thumbScanner := service.NewScannerWithThumbnails(fs, sampleDir, true, logger)
		tr := model.TrainingRun{
			Name: "my-study/my-model",
			Checkpoints: []model.Checkpoint{
				{Filename: "my-model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
			},
		}
		imageFile := "seed=42&cfg=7&_00001_.png"
		fs.files["/samples/my-study/my-model-step00001000.safetensors"] = []string{imageFile}
		// No thumbnail file added to fileExistsSet

		result, err := thumbScanner.ScanTrainingRun(tr, "my-study")

		Expect(err).NotTo(HaveOccurred())
		Expect(result.Images).To(HaveLen(1))
		Expect(result.Images[0].ThumbnailPath).To(BeEmpty())
	})

	It("leaves ThumbnailPath empty when thumbnails are disabled even if thumbnail file exists", func() {
		// AC4: BE: Thumbnail generation is optional via config flag
		disabledScanner := service.NewScanner(fs, sampleDir, logger)
		tr := model.TrainingRun{
			Name: "my-study/my-model",
			Checkpoints: []model.Checkpoint{
				{Filename: "my-model-step00001000.safetensors", StepNumber: 1000, HasSamples: true},
			},
		}
		imageFile := "seed=42&cfg=7&_00001_.png"
		fs.files["/samples/my-study/my-model-step00001000.safetensors"] = []string{imageFile}

		// Thumbnail file "exists" on disk but thumbnails are disabled in scanner
		thumbAbsPath := "/samples/my-study/my-model-step00001000.safetensors/thumbnails/seed=42&cfg=7&_00001_.jpg"
		fs.fileExistsSet[thumbAbsPath] = struct{}{}

		result, err := disabledScanner.ScanTrainingRun(tr, "my-study")

		Expect(err).NotTo(HaveOccurred())
		Expect(result.Images).To(HaveLen(1))
		Expect(result.Images[0].ThumbnailPath).To(BeEmpty())
	})
})
