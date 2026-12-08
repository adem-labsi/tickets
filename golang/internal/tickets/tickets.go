package tickets

import "net/http"

func Test(w http.ResponseWriter, req *http.Request) {

	w.Write([]byte("hello blyat"))

}
