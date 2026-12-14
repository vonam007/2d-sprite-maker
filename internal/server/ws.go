package server

import (
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/vonam007/2d-sprite-maker/internal/store"
)

type wsClient struct {
	conn *websocket.Conn
	send chan []byte
}

type WSHub struct {
	mu       sync.Mutex
	clients  map[*wsClient]bool
	upgrader websocket.Upgrader
	unsub    func()
	stopCh   chan struct{}
	once     sync.Once
}

func NewWSHub(st *store.ProjectStore) *WSHub {
	events, unsub := st.Subscribe()
	h := &WSHub{
		clients: make(map[*wsClient]bool),
		upgrader: websocket.Upgrader{
			CheckOrigin: func(r *http.Request) bool { return true },
		},
		unsub:  unsub,
		stopCh: make(chan struct{}),
	}
	go h.run(events)
	return h
}

func (h *WSHub) Close() {
	h.once.Do(func() {
		close(h.stopCh)
		if h.unsub != nil {
			h.unsub()
		}
		h.mu.Lock()
		for c := range h.clients {
			delete(h.clients, c)
			close(c.send)
			_ = c.conn.Close()
		}
		h.mu.Unlock()
	})
}

func (h *WSHub) run(events <-chan store.StoreEvent) {
	for {
		select {
		case <-h.stopCh:
			return
		case ev, ok := <-events:
			if !ok {
				return
			}
			raw, err := json.Marshal(ev)
			if err != nil {
				continue
			}
			h.broadcast(raw)
		}
	}
}

func (h *WSHub) broadcast(msg []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.clients {
		select {
		case c.send <- msg:
		default:
			delete(h.clients, c)
			close(c.send)
			_ = c.conn.Close()
		}
	}
}

func (h *WSHub) ServeWS(w http.ResponseWriter, r *http.Request) {
	conn, err := h.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	client := &wsClient{
		conn: conn,
		send: make(chan []byte, 64),
	}

	h.mu.Lock()
	h.clients[client] = true
	h.mu.Unlock()

	hello, _ := json.Marshal(map[string]any{"type": "connected"})
	select {
	case client.send <- hello:
	default:
	}

	// Single writer goroutine per connection
	go func() {
		ticker := time.NewTicker(30 * time.Second)
		defer func() {
			ticker.Stop()
			_ = conn.Close()
		}()
		for {
			select {
			case msg, ok := <-client.send:
				if !ok {
					_ = conn.SetWriteDeadline(time.Now().Add(2 * time.Second))
					_ = conn.WriteMessage(websocket.CloseMessage, []byte{})
					return
				}
				_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
					return
				}
			case <-ticker.C:
				_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
					return
				}
			}
		}
	}()

	// Reader cleans up on disconnect
	conn.SetReadLimit(1024 * 1024)
	_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
	conn.SetPongHandler(func(string) error {
		_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
		return nil
	})
	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			break
		}
	}

	h.mu.Lock()
	if h.clients[client] {
		delete(h.clients, client)
		close(client.send)
	}
	h.mu.Unlock()
}
