package serializers

// IntSerializer validates an int with the checks chained in Serialize.
type IntSerializer struct {
	Value     int
	Errors    []error
	Serialize func(*IntSerializer)
}

func (s *IntSerializer) Run() []error {
	s.Serialize(s)
	return s.Errors
}

func (s *IntSerializer) Min(n int) *IntSerializer {
	if s.Value < n {
		s.Errors = append(s.Errors, check("out_of_range", map[string]any{"min": n}, "min %d", n))
	}
	return s
}

func (s *IntSerializer) Max(n int) *IntSerializer {
	if s.Value > n {
		s.Errors = append(s.Errors, check("out_of_range", map[string]any{"max": n}, "max %d", n))
	}
	return s
}

func (s *IntSerializer) LessThanOrEqual(n int) *IntSerializer {
	return s.Max(n)
}

func (s *IntSerializer) GreaterThanOrEqual(n int) *IntSerializer {
	return s.Min(n)
}

func (s *IntSerializer) LessThan(n int) *IntSerializer {
	return s.Max(n - 1)
}

func (s *IntSerializer) GreaterThan(n int) *IntSerializer {
	return s.Min(n + 1)
}

func (s *IntSerializer) NotEqual(n int) *IntSerializer {
	if s.Value == n {
		s.Errors = append(s.Errors, check("invalid_value", nil, "should not equal %d", n))
	}
	return s
}

func (s *IntSerializer) Equal(n int) *IntSerializer {
	if s.Value != n {
		s.Errors = append(s.Errors, check("invalid_value", nil, "should equal %d", n))
	}
	return s
}
