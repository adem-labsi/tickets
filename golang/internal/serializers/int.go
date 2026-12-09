package serializers

// Int_serializer validates an int with the checks chained in Serialize.
type Int_serializer struct {
	Value     int
	Errors    []error
	Serialize func(*Int_serializer)
}

func (s *Int_serializer) Run() []error {
	s.Serialize(s)
	return s.Errors
}

func (s *Int_serializer) Min(n int) *Int_serializer {
	if s.Value < n {
		s.Errors = append(s.Errors, check("out_of_range", map[string]any{"min": n}, "min %d", n))
	}
	return s
}

func (s *Int_serializer) Max(n int) *Int_serializer {
	if s.Value > n {
		s.Errors = append(s.Errors, check("out_of_range", map[string]any{"max": n}, "max %d", n))
	}
	return s
}

func (s *Int_serializer) Less_than_or_equal(n int) *Int_serializer {
	return s.Max(n)
}

func (s *Int_serializer) Greater_than_or_equal(n int) *Int_serializer {
	return s.Min(n)
}

func (s *Int_serializer) Less_than(n int) *Int_serializer {
	return s.Max(n - 1)
}

func (s *Int_serializer) Greater_than(n int) *Int_serializer {
	return s.Min(n + 1)
}

func (s *Int_serializer) Not_equal(n int) *Int_serializer {
	if s.Value == n {
		s.Errors = append(s.Errors, check("invalid_value", nil, "should not equal %d", n))
	}
	return s
}

func (s *Int_serializer) Equal(n int) *Int_serializer {
	if s.Value != n {
		s.Errors = append(s.Errors, check("invalid_value", nil, "should equal %d", n))
	}
	return s
}
