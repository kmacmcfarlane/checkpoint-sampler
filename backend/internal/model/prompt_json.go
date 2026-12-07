package model

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
)

// ErrPromptJSONPathMissing is returned when a study's prompt prefix must be
// applied to a JSON prompt but the workflow template names no field to put it
// in (no cs_prompt_json_path on its positive_prompt node).
var ErrPromptJSONPathMissing = errors.New("prompt is a JSON object but the workflow template sets no cs_prompt_json_path for the prompt prefix")

// IsJSONPrompt reports whether a prompt is a JSON object (a structured caption,
// as Ideogram 4 uses) rather than plain text.
func IsJSONPrompt(promptText string) bool {
	trimmed := strings.TrimSpace(promptText)
	return strings.HasPrefix(trimmed, "{") && json.Valid([]byte(trimmed))
}

// JoinPromptPrefixAtPath applies a study's prompt prefix to a prompt (S-181).
//
// A plain-text prompt gets the prefix in front, exactly as JoinPromptPrefix
// does. A JSON-object prompt gets the prefix at the start of the string field
// named by jsonPath (dot-separated keys, e.g. "high_level_description"), with
// the same separator logic; the object's key order is kept and the result is
// minified, so key-order-sensitive caption verifiers still pass. A field that
// already starts with the joined prefix (the prefix plus its separator, e.g.
// "psai4rt. ") is left alone, so "psai4rt2 …" still gets the prefix. Duplicate
// keys collapse to one, holding the last value, as JSON parsers read them. An empty prefix returns the
// prompt unchanged. A JSON prompt with a non-empty prefix and no jsonPath
// returns ErrPromptJSONPathMissing rather than corrupting the JSON.
func JoinPromptPrefixAtPath(prefix, promptText, jsonPath string) (string, error) {
	if prefix == "" {
		return promptText, nil
	}
	if !IsJSONPrompt(promptText) {
		return JoinPromptPrefix(prefix, promptText), nil
	}
	if jsonPath == "" {
		return "", ErrPromptJSONPathMissing
	}

	root, err := decodeOrderedJSON(strings.TrimSpace(promptText))
	if err != nil {
		return "", fmt.Errorf("parsing JSON prompt: %w", err)
	}
	obj, ok := root.(*orderedObject)
	if !ok {
		return "", fmt.Errorf("JSON prompt is not an object")
	}

	keys := strings.Split(jsonPath, ".")
	for i, key := range keys {
		val, found := obj.get(key)
		if !found {
			return "", fmt.Errorf("JSON prompt has no field %q (cs_prompt_json_path %q)", strings.Join(keys[:i+1], "."), jsonPath)
		}
		if i < len(keys)-1 {
			next, isObj := val.(*orderedObject)
			if !isObj {
				return "", fmt.Errorf("JSON prompt field %q is not an object (cs_prompt_json_path %q)", strings.Join(keys[:i+1], "."), jsonPath)
			}
			obj = next
			continue
		}
		text, isString := val.(string)
		if !isString {
			return "", fmt.Errorf("JSON prompt field %q is not a string (cs_prompt_json_path %q)", jsonPath, jsonPath)
		}
		if !strings.HasPrefix(text, JoinPromptPrefix(prefix, "")) {
			obj.set(key, JoinPromptPrefix(prefix, text))
		}
	}

	var buf bytes.Buffer
	if err := writeOrderedJSON(&buf, root); err != nil {
		return "", fmt.Errorf("encoding JSON prompt: %w", err)
	}
	return buf.String(), nil
}

// orderedObject is a JSON object that remembers its key order.
type orderedObject struct {
	keys   []string
	values map[string]interface{}
}

func (o *orderedObject) get(key string) (interface{}, bool) {
	v, ok := o.values[key]
	return v, ok
}

func (o *orderedObject) set(key string, value interface{}) {
	if _, ok := o.values[key]; !ok {
		o.keys = append(o.keys, key)
	}
	o.values[key] = value
}

// decodeOrderedJSON decodes one JSON value, keeping object key order. Numbers
// are kept as json.Number so they round-trip unchanged.
func decodeOrderedJSON(text string) (interface{}, error) {
	dec := json.NewDecoder(strings.NewReader(text))
	dec.UseNumber()
	val, err := decodeOrderedValue(dec)
	if err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, fmt.Errorf("unexpected data after the JSON value")
	}
	return val, nil
}

func decodeOrderedValue(dec *json.Decoder) (interface{}, error) {
	tok, err := dec.Token()
	if err != nil {
		return nil, err
	}
	delim, isDelim := tok.(json.Delim)
	if !isDelim {
		return tok, nil
	}
	switch delim {
	case '{':
		obj := &orderedObject{values: map[string]interface{}{}}
		for dec.More() {
			keyTok, err := dec.Token()
			if err != nil {
				return nil, err
			}
			key, ok := keyTok.(string)
			if !ok {
				return nil, fmt.Errorf("object key is not a string")
			}
			val, err := decodeOrderedValue(dec)
			if err != nil {
				return nil, err
			}
			obj.set(key, val)
		}
		if _, err := dec.Token(); err != nil { // closing '}'
			return nil, err
		}
		return obj, nil
	case '[':
		arr := []interface{}{}
		for dec.More() {
			val, err := decodeOrderedValue(dec)
			if err != nil {
				return nil, err
			}
			arr = append(arr, val)
		}
		if _, err := dec.Token(); err != nil { // closing ']'
			return nil, err
		}
		return arr, nil
	default:
		return nil, fmt.Errorf("unexpected delimiter %q", delim)
	}
}

// writeOrderedJSON writes a value decoded by decodeOrderedJSON as minified JSON
// (separators "," and ":", non-ASCII and HTML characters unescaped).
func writeOrderedJSON(buf *bytes.Buffer, val interface{}) error {
	switch v := val.(type) {
	case *orderedObject:
		buf.WriteByte('{')
		for i, key := range v.keys {
			if i > 0 {
				buf.WriteByte(',')
			}
			if err := writeJSONScalar(buf, key); err != nil {
				return err
			}
			buf.WriteByte(':')
			if err := writeOrderedJSON(buf, v.values[key]); err != nil {
				return err
			}
		}
		buf.WriteByte('}')
	case []interface{}:
		buf.WriteByte('[')
		for i, item := range v {
			if i > 0 {
				buf.WriteByte(',')
			}
			if err := writeOrderedJSON(buf, item); err != nil {
				return err
			}
		}
		buf.WriteByte(']')
	default:
		return writeJSONScalar(buf, v)
	}
	return nil
}

func writeJSONScalar(buf *bytes.Buffer, val interface{}) error {
	var scalar bytes.Buffer
	enc := json.NewEncoder(&scalar)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(val); err != nil {
		return err
	}
	buf.Write(bytes.TrimRight(scalar.Bytes(), "\n"))
	return nil
}
