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

// CheckError is what a single check reports: a contract ValidationIssueCode
// (too_short, out_of_range, not_in_options...) plus an English message.
type CheckError struct {
	Code    string
	Message string
	Params  map[string]any
}

func (e *CheckError) Error() string { return e.Message }

func check(code string, params map[string]any, format string, args ...any) error {
	return &CheckError{Code: code, Message: fmt.Sprintf(format, args...), Params: params}
}

// ValidationError holds every invalid field of a request.
type ValidationError struct {
	Issues []Issue
}

func (e *ValidationError) Error() string {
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

// FieldError returns a ValidationError with one issue.
func FieldError(path, code, message string) error {
	return &ValidationError{Issues: []Issue{{Path: path, Code: code, Message: message}}}
}

// Join merges the issues of several validation errors (nil ones are
// skipped). It returns nil when none failed.
func Join(errs ...error) error {
	var issues []Issue
	for _, err := range errs {
		if err != nil {
			issues = append(issues, IssuesOf(err)...)
		}
	}
	if len(issues) == 0 {
		return nil
	}
	return &ValidationError{Issues: issues}
}

// IssuesOf turns any error into validation issues. A ValidationError keeps
// its issues; any other error becomes one invalid_body issue on the whole
// request (path "").
func IssuesOf(err error) []Issue {
	var ve *ValidationError
	if errors.As(err, &ve) {
		return ve.Issues
	}
	return []Issue{{Path: "", Code: "invalid_body", Message: err.Error()}}
}
