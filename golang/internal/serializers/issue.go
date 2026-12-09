package serializers

import (
	"errors"
	"fmt"
	"strings"
)

// Issue is one invalid field, sent in error.details of a 400
// validation_failed (contract: ValidationIssue).
type Issue struct {
	Path    string         `json:"path"`
	Code    string         `json:"code"`
	Message string         `json:"message"`
	Params  map[string]any `json:"params,omitempty"`
}

// Check_error is what a single check reports: a contract ValidationIssueCode
// (too_short, out_of_range, not_in_options...) plus an English message.
type Check_error struct {
	Code    string
	Message string
	Params  map[string]any
}

func (e *Check_error) Error() string { return e.Message }

func check(code string, params map[string]any, format string, args ...any) error {
	return &Check_error{Code: code, Message: fmt.Sprintf(format, args...), Params: params}
}

// Validation_error holds every invalid field of a request.
type Validation_error struct {
	Issues []Issue
}

func (e *Validation_error) Error() string {
	parts := make([]string, len(e.Issues))
	for i, is := range e.Issues {
		if is.Path == "" {
			parts[i] = is.Message
		} else {
			parts[i] = is.Path + ": " + is.Message
		}
	}
	return strings.Join(parts, "; ")
}

// Field_error returns a Validation_error with one issue.
func Field_error(path, code, message string) error {
	return &Validation_error{Issues: []Issue{{Path: path, Code: code, Message: message}}}
}

// Join merges the issues of several validation errors (nil ones are
// skipped). It returns nil when none failed.
func Join(errs ...error) error {
	var issues []Issue
	for _, err := range errs {
		if err != nil {
			issues = append(issues, Issues_of(err)...)
		}
	}
	if len(issues) == 0 {
		return nil
	}
	return &Validation_error{Issues: issues}
}

// Issues_of turns any error into validation issues. A Validation_error keeps
// its issues; any other error becomes one invalid_body issue on the whole
// request (path "").
func Issues_of(err error) []Issue {
	var ve *Validation_error
	if errors.As(err, &ve) {
		return ve.Issues
	}
	return []Issue{{Path: "", Code: "invalid_body", Message: err.Error()}}
}
