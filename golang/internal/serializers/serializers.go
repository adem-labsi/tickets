// Package serializers validates request values before they reach svn commands.
package serializers

import (
	"errors"
	"fmt"
)

// FieldSerializer checks one value and returns what's wrong with it.
type FieldSerializer interface {
	Run() []error
}

// FieldSerializerMap validates several named values together.
type FieldSerializerMap map[string]FieldSerializer

// MapSerialize runs every serializer and joins their errors, each prefixed
// with its field name. It returns nil when all values are valid.
func (m FieldSerializerMap) MapSerialize() error {
	var errs []error
	for key, serializer := range m {
		for _, err := range serializer.Run() {
			errs = append(errs, fmt.Errorf("%s: %w", key, err))
		}
	}
	return errors.Join(errs...)
}
