// Package serializers validates request values before they reach svn commands.
package serializers

import "sort"

// FieldSerializer checks one value and returns what's wrong with it.
type FieldSerializer interface {
	Run() []error
}

// FieldSerializerMap validates several named values together.
type FieldSerializerMap map[string]FieldSerializer

// MapSerialize runs every serializer and returns a *ValidationError with one
// issue per failed check (path = field name), or nil when all values are valid.
func (m FieldSerializerMap) MapSerialize() error {
	var issues []Issue
	for key, serializer := range m {
		for _, err := range serializer.Run() {
			is := Issue{Path: key, Code: "invalid_value", Message: err.Error()}
			if ce, ok := err.(*CheckError); ok {
				is.Code, is.Params = ce.Code, ce.Params
			}
			issues = append(issues, is)
		}
	}
	if len(issues) == 0 {
		return nil
	}
	sort.SliceStable(issues, func(i, j int) bool { return issues[i].Path < issues[j].Path })
	return &ValidationError{Issues: issues}
}
