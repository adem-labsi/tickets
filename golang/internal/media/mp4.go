package media

import (
	"encoding/binary"
	"errors"
	"io"
	"math"
	"os"
)

// mp4_info is what is read from an mp4's boxes.
type mp4_info struct {
	duration_sec  int
	width, height int
}

// read_mp4 walks the boxes of an mp4 file (the moov box may be anywhere,
// also at the end) and reads the duration (mvhd) and the video size (the
// first tkhd with a size).
func read_mp4(path string) (mp4_info, error) {
	f, err := os.Open(path)
	if err != nil {
		return mp4_info{}, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return mp4_info{}, err
	}
	var info mp4_info
	found := false
	err = walk_boxes(f, 0, st.Size(), func(typ string, start, size int64) (bool, error) {
		switch typ {
		case "moov", "trak":
			return true, nil // descend
		case "mvhd":
			d, err := read_mvhd(f, start, size)
			if err != nil {
				return false, err
			}
			info.duration_sec, found = d, true
		case "tkhd":
			w, h, err := read_tkhd(f, start, size)
			if err != nil {
				return false, err
			}
			if info.width == 0 && w > 0 && h > 0 {
				info.width, info.height = w, h
			}
		}
		return false, nil
	})
	if err != nil {
		return mp4_info{}, err
	}
	if !found || info.duration_sec < 1 {
		return mp4_info{}, errors.New("no duration (mvhd box) in the mp4")
	}
	return info, nil
}

// walk_boxes calls visit for each box in [from, to). visit returns true to
// walk the box's children.
func walk_boxes(f *os.File, from, to int64, visit func(typ string, start, size int64) (bool, error)) error {
	hdr := make([]byte, 16)
	for pos := from; pos+8 <= to; {
		if _, err := f.ReadAt(hdr[:8], pos); err != nil {
			return err
		}
		size := int64(binary.BigEndian.Uint32(hdr[:4]))
		typ := string(hdr[4:8])
		head_len := int64(8)
		switch size {
		case 1: // 64-bit size follows
			if _, err := f.ReadAt(hdr[8:16], pos+8); err != nil {
				return err
			}
			size = int64(binary.BigEndian.Uint64(hdr[8:16]))
			head_len = 16
		case 0: // to the end
			size = to - pos
		}
		if size < head_len || pos+size > to {
			return errors.New("broken mp4 box " + typ)
		}
		descend, err := visit(typ, pos+head_len, size-head_len)
		if err != nil {
			return err
		}
		if descend {
			if err := walk_boxes(f, pos+head_len, pos+size, visit); err != nil {
				return err
			}
		}
		pos += size
	}
	return nil
}

func read_box(f *os.File, start, size, need int64) ([]byte, error) {
	if size < need {
		return nil, io.ErrUnexpectedEOF
	}
	b := make([]byte, need)
	_, err := f.ReadAt(b, start)
	return b, err
}

func read_mvhd(f *os.File, start, size int64) (int, error) {
	b, err := read_box(f, start, size, 32)
	if err != nil {
		return 0, err
	}
	var scale, dur uint64
	if b[0] == 1 { // version 1: 64-bit times
		scale = uint64(binary.BigEndian.Uint32(b[20:24]))
		dur = binary.BigEndian.Uint64(b[24:32])
	} else {
		scale = uint64(binary.BigEndian.Uint32(b[12:16]))
		dur = uint64(binary.BigEndian.Uint32(b[16:20]))
	}
	if scale == 0 {
		return 0, errors.New("mp4 time scale is 0")
	}
	return int(math.Ceil(float64(dur) / float64(scale))), nil
}

func read_tkhd(f *os.File, start, size int64) (int, int, error) {
	off := int64(76) // version 0: width/height (16.16) at 76 and 80
	b, err := read_box(f, start, size, 1)
	if err != nil {
		return 0, 0, err
	}
	if b[0] == 1 {
		off = 88
	}
	b, err = read_box(f, start, size, off+8)
	if err != nil {
		return 0, 0, err
	}
	w := int(binary.BigEndian.Uint32(b[off:off+4]) >> 16)
	h := int(binary.BigEndian.Uint32(b[off+4:off+8]) >> 16)
	return w, h, nil
}
