package serializers

import "strings"

// String_serializer validates a string with the checks chained in Serialize.
type String_serializer struct {
	Value     string
	Errors    []error
	Serialize func(*String_serializer)
}

func (s *String_serializer) Run() []error {
	s.Serialize(s)
	return s.Errors
}

func (s *String_serializer) Max(n int) *String_serializer {
	if len(s.Value) > n {
		s.Errors = append(s.Errors, check("too_long", map[string]any{"max": n}, "max length %d", n))
	}
	return s
}

func (s *String_serializer) Not_contain(substr string) *String_serializer {
	if strings.Contains(s.Value, substr) {
		s.Errors = append(s.Errors, check("invalid_value", nil, "should not contain %q", substr))
	}
	return s
}

func (s *String_serializer) No_shell_chars() *String_serializer {
	const dangerous = ";|&`$(){}[]<>\\!#~"
	for _, c := range dangerous {
		if strings.ContainsRune(s.Value, c) {
			s.Errors = append(s.Errors, check("invalid_format", nil, "contains illegal character %q", c))
		}
	}
	return s
}

func (s *String_serializer) No_path_traversal() *String_serializer {
	if strings.Contains(s.Value, "..") {
		s.Errors = append(s.Errors, check("invalid_format", nil, "path traversal not allowed"))
	}
	return s
}

func (s *String_serializer) No_flag_injection() *String_serializer {
	if strings.HasPrefix(s.Value, "-") {
		s.Errors = append(s.Errors, check("invalid_format", nil, "value must not start with '-'"))
	}
	return s
}

func (s *String_serializer) Min(n int) *String_serializer {
	if len(s.Value) < n {
		s.Errors = append(s.Errors, check("too_short", map[string]any{"min": n}, "min length %d", n))
	}
	return s
}

func (s *String_serializer) One_of(values ...string) *String_serializer {
	for _, v := range values {
		if s.Value == v {
			return s
		}
	}
	s.Errors = append(s.Errors, check("not_in_options", map[string]any{"options": values}, "should be one of %q", values))
	return s
}
