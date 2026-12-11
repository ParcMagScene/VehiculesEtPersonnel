# GÉNÉRÉ par scripts/render-mediamtx-config.mjs — ne pas modifier à la main.
# L'adresse du réseau local est calculée au démarrage (aucune IP en dur).
# Voir docs/02-Securite/VIDEO_HARDENING.md

api: yes
apiAddress: 127.0.0.1:9997

webrtc: yes
# WHEP et média WebRTC : uniquement l'adresse du réseau local.
webrtcAddress: {{LAN_IP}}:8889
webrtcLocalUDPAddress: {{LAN_IP}}:8189

rtsp: yes
rtspAddress: 127.0.0.1:8554

rtmp: no
hls: no
srt: no

authMethod: internal
authInternalUsers:
  - user: emag-backend
    pass: {{MEDIAMTX_PASSWORD}}
    permissions:
      - action: api
      - action: read

paths:
