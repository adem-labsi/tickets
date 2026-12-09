// Package serializers validates request values before they reach svn commands.
package serializers

import "sort"

// Field_serializer checks one value and returns what's wrong with it.
type Field_serializer interface {
	Run() []error
}

// Field_serializer_map validates several named values together.
type Field_serializer_map map[string]Field_serializer

// Map_serialize runs every serializer and returns a *Validation_error with one
// issue per failed check (path = field name), or nil when all values are valid.
func (m Field_serializer_map) Map_serialize() error {
	var issues []Issue
	for key, serializer := range m {
		for _, err := range serializer.Run() {
			is := Issue{Path: key, Code: "invalid_value", Message: err.Error()}
			if ce, ok := err.(*Check_error); ok {
				is.Code, is.Params = ce.Code, ce.Params
			}
			issues = append(issues, is)
		}
	}
	if len(issues) == 0 {
		return nil
	}
	sort.SliceStable(issues, func(i, j int) bool { return issues[i].Path < issues[j].Path })
	return &Validation_error{Issues: issues}
}
