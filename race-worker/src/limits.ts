// Limits the race Worker sets for itself, shared by the lobby directory and the race rooms.

/**
 * Connections from one internet address, and sign-ins it may make in a burst. A school, a LAN party or a phone
 * carrier puts many players behind one address, so these are well above the Node server's (8 and 6).
 * SUIKART_MAX_CONNS_PER_IP and SUIKART_AUTH_BURST override them.
 */
export const RACE_CONNS_PER_IP = 32,
  RACE_AUTH_BURST = 24;
