package serializers

import "strings"

// StringSerializer validates a string with the checks chained in Serialize.
type StringSerializer struct {
	Value     string
	Errors    []error
	Serialize func(*StringSerializer)
}

func (s *StringSerializer) Run() []error {
	s.Serialize(s)
	return s.Errors
}

func (s *StringSerializer) Max(n int) *StringSerializer {
	if len(s.Value) > n {
		s.Errors = append(s.Errors, check("too_long", map[string]any{"max": n}, "max length %d", n))
	}
	return s
}

func (s *StringSerializer) NotContain(substr string) *StringSerializer {
	if strings.Contains(s.Value, substr) {
		s.Errors = append(s.Errors, check("invalid_value", nil, "should not contain %q", substr))
	}
	return s
}

func (s *StringSerializer) NoShellChars() *StringSerializer {
	const dangerous = ";|&`$(){}[]<>\\!#~"
	for _, c := range dangerous {
		if strings.ContainsRune(s.Value, c) {
			s.Errors = append(s.Errors, check("invalid_format", nil, "contains illegal character %q", c))
		}
	}
	return s
}

func (s *StringSerializer) NoPathTraversal() *StringSerializer {
	if strings.Contains(s.Value, "..") {
		s.Errors = append(s.Errors, check("invalid_format", nil, "path traversal not allowed"))
	}
	return s
}

func (s *StringSerializer) NoFlagInjection() *StringSerializer {
	if strings.HasPrefix(s.Value, "-") {
		s.Errors = append(s.Errors, check("invalid_format", nil, "value must not start with '-'"))
	}
	return s
}

func (s *StringSerializer) Min(n int) *StringSerializer {
	if len(s.Value) < n {
		s.Errors = append(s.Errors, check("too_short", map[string]any{"min": n}, "min length %d", n))
	}
	return s
}

func (s *StringSerializer) OneOf(values ...string) *StringSerializer {
	for _, v := range values {
		if s.Value == v {
			return s
		}
	}
	s.Errors = append(s.Errors, check("not_in_options", map[string]any{"options": values}, "should be one of %q", values))
	return s
}
