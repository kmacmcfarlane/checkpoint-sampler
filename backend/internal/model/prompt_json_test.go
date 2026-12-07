package model_test

import (
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"

	"github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/model"
)

var _ = Describe("IsJSONPrompt", func() {
	DescribeTable("tells JSON-object prompts from plain text",
		func(text string, expected bool) {
			Expect(model.IsJSONPrompt(text)).To(Equal(expected))
		},
		Entry("minified object", `{"high_level_description":"a cat"}`, true),
		Entry("object with surrounding whitespace", "  \n{\"a\":1}\n", true),
		Entry("plain text", "a cat on a mat", false),
		Entry("text starting with a brace but invalid JSON", "{not json", false),
		Entry("JSON array is not an object prompt", `["a","b"]`, false),
		Entry("empty", "", false),
	)
})

var _ = Describe("JoinPromptPrefixAtPath", func() {
	const caption = `{"high_level_description":"A wide photograph.","style_description":{"aesthetics":"surreal atmosphere"},"compositional_deconstruction":{"background":"grey","elements":[]}}`

	It("returns the prompt unchanged when the prefix is empty", func() {
		out, err := model.JoinPromptPrefixAtPath("", caption, "")
		Expect(err).NotTo(HaveOccurred())
		Expect(out).To(Equal(caption))
	})

	It("prepends to plain-text prompts like JoinPromptPrefix", func() {
		out, err := model.JoinPromptPrefixAtPath("psai4rt", "a cat", "high_level_description")
		Expect(err).NotTo(HaveOccurred())
		Expect(out).To(Equal(model.JoinPromptPrefix("psai4rt", "a cat")))
	})

	It("inserts the prefix into the named field and keeps key order", func() {
		out, err := model.JoinPromptPrefixAtPath("psai4rt. ", caption, "high_level_description")
		Expect(err).NotTo(HaveOccurred())
		Expect(out).To(Equal(`{"high_level_description":"psai4rt. A wide photograph.","style_description":{"aesthetics":"surreal atmosphere"},"compositional_deconstruction":{"background":"grey","elements":[]}}`))
	})

	It("uses the smart separator for a bare prefix", func() {
		out, err := model.JoinPromptPrefixAtPath("psai4rt", caption, "high_level_description")
		Expect(err).NotTo(HaveOccurred())
		Expect(out).To(HavePrefix(`{"high_level_description":"psai4rt. A wide photograph."`))
	})

	It("follows a dotted path into nested objects", func() {
		out, err := model.JoinPromptPrefixAtPath("trigger, ", caption, "style_description.aesthetics")
		Expect(err).NotTo(HaveOccurred())
		Expect(out).To(ContainSubstring(`"style_description":{"aesthetics":"trigger, surreal atmosphere"}`))
	})

	It("does not add the prefix twice", func() {
		already := `{"high_level_description":"psai4rt. A wide photograph."}`
		out, err := model.JoinPromptPrefixAtPath("psai4rt. ", already, "high_level_description")
		Expect(err).NotTo(HaveOccurred())
		Expect(out).To(Equal(already))
	})

	DescribeTable("adds the prefix when the field only starts with the same characters",
		func(prefix, field, expected string) {
			out, err := model.JoinPromptPrefixAtPath(prefix, `{"d":"`+field+`"}`, "d")
			Expect(err).NotTo(HaveOccurred())
			Expect(out).To(Equal(`{"d":"` + expected + `"}`))
		},
		Entry("a longer word", "psai4rt", "psai4rt2 style", "psai4rt. psai4rt2 style"),
		Entry("a phrase prefix of a longer phrase", "a photo", "a photograph of a cat", "a photo. a photograph of a cat"),
		Entry("prefix with its own separator already present", "psai4rt, ", "psai4rt, a cat", "psai4rt, a cat"),
	)

	It("minifies a pretty-printed prompt and keeps non-ASCII and HTML characters unescaped", func() {
		pretty := "{\n  \"high_level_description\": \"Café <night> & stars\",\n  \"n\": 1.50\n}"
		out, err := model.JoinPromptPrefixAtPath("psai4rt. ", pretty, "high_level_description")
		Expect(err).NotTo(HaveOccurred())
		Expect(out).To(Equal(`{"high_level_description":"psai4rt. Café <night> & stars","n":1.50}`))
	})

	It("refuses a JSON prompt when the template names no field", func() {
		_, err := model.JoinPromptPrefixAtPath("psai4rt. ", caption, "")
		Expect(err).To(MatchError(model.ErrPromptJSONPathMissing))
	})

	DescribeTable("rejects a path that does not lead to a string",
		func(path, message string) {
			_, err := model.JoinPromptPrefixAtPath("psai4rt. ", caption, path)
			Expect(err).To(MatchError(ContainSubstring(message)))
		},
		Entry("missing field", "missing_key", `no field "missing_key"`),
		Entry("missing nested field", "style_description.lighting", `no field "style_description.lighting"`),
		Entry("non-string target", "compositional_deconstruction", "is not a string"),
		Entry("path through a non-object", "high_level_description.x", "is not an object"),
	)
})
