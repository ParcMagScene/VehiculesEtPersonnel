import './MessagingPanel.css';

import { format, isToday, isYesterday } from 'date-fns';
import { fr } from 'date-fns/locale';
import {
  ArrowLeft,
  Download,
  File,
  Image,
  MessageSquare,
  Paperclip,
  Plus,
  Send,
  Smile,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  Button,
  EmptyState,
  Input,
  Modal,
  ModalBody,
  ModalHeader,
  Textarea,
  Tooltip,
} from '@/design-system';

import { useToast } from '../../hooks/useToast';
import api, { getApiUrl } from '../../utils/api';
import { subscribeMessaging } from '../../utils/messagingStream';
import { AVATAR_COLORS } from '../../constants/colors';

const API_BASE_URL = getApiUrl();

// Repli polling, uniquement quand le flux SSE n'est pas ouvert.
const FALLBACK_POLL_MS = 30000;
// Fusion des rafraîchissements déclenchés par le flux (new_message + unread_update).
const CONVERSATIONS_REFRESH_MIN_MS = 1200;
// Accusé de lecture différé : une seule écriture par ouverture de conversation.
const READ_RECEIPT_DEBOUNCE_MS = 800;
// Fenêtre de corrélation entre new_message et l'unread_update qui le suit.
const NEW_MESSAGE_CORRELATION_MS = 1500;

// Emojis par catégorie pour le picker rapide
const EMOJI_CATEGORIES = [
  {
    name: '😊 Smileys',
    emojis: [
      '😀',
      '😃',
      '😄',
      '😁',
      '😆',
      '😅',
      '🤣',
      '😂',
      '🙂',
      '🙃',
      '😉',
      '😊',
      '😇',
      '🥰',
      '😍',
      '🤩',
      '😘',
      '😗',
      '😚',
      '😙',
      '🥲',
      '😋',
      '😛',
      '😜',
      '🤪',
      '😝',
      '🤑',
      '🤗',
      '🤭',
      '🤫',
      '🤔',
      '🤐',
      '🤨',
      '😐',
      '😑',
      '😶',
      '😏',
      '😒',
      '🙄',
      '😬',
      '🤥',
      '😌',
      '😔',
      '😪',
      '🤤',
      '😴',
      '😷',
      '🤒',
      '🤕',
      '🤢',
      '🤮',
      '🤧',
      '🥵',
      '🥶',
      '🥴',
      '😵',
      '🤯',
      '🤠',
      '🥳',
      '🥸',
      '😎',
      '🤓',
      '🧐',
      '😕',
      '😟',
      '🙁',
      '☹️',
      '😮',
      '😯',
      '😲',
      '😳',
      '🥺',
      '😦',
      '😧',
      '😨',
      '😰',
      '😥',
      '😢',
      '😭',
      '😱',
      '😖',
      '😣',
      '😞',
      '😓',
      '😩',
      '😫',
      '🥱',
      '😤',
      '😡',
      '😠',
      '🤬',
      '😈',
      '👿',
      '💀',
      '☠️',
      '💩',
      '🤡',
      '👹',
      '👺',
      '👻',
      '👽',
      '👾',
      '🤖',
      '😺',
      '😸',
      '😹',
      '😻',
      '😼',
      '😽',
      '🙀',
      '😿',
      '😾',
    ],
  },
  {
    name: '👋 Gestes & Personnes',
    emojis: [
      '👋',
      '🤚',
      '🖐️',
      '✋',
      '🖖',
      '👌',
      '🤌',
      '🤏',
      '✌️',
      '🤞',
      '🤟',
      '🤘',
      '🤙',
      '👈',
      '👉',
      '👆',
      '🖕',
      '👇',
      '☝️',
      '👍',
      '👎',
      '✊',
      '👊',
      '🤛',
      '🤜',
      '👏',
      '🙌',
      '👐',
      '🤲',
      '🤝',
      '🙏',
      '✍️',
      '💅',
      '🤳',
      '💪',
      '🦾',
      '🦿',
      '🦵',
      '🦶',
      '👂',
      '🦻',
      '👃',
      '🧠',
      '🫀',
      '🫁',
      '🦷',
      '🦴',
      '👀',
      '👁️',
      '👅',
      '👄',
      '💋',
      '🩸',
      '👶',
      '🧒',
      '👦',
      '👧',
      '🧑',
      '👱',
      '👨',
      '🧔',
      '👩',
      '🧓',
      '👴',
      '👵',
      '🙍',
      '🙎',
      '🙅',
      '🙆',
      '💁',
      '🙋',
      '🧏',
      '🙇',
      '🤦',
      '🤷',
      '👮',
      '🕵️',
      '💂',
      '🥷',
      '👷',
      '🤴',
      '👸',
      '👳',
      '🧕',
      '🤵',
      '👰',
      '🤰',
      '🤱',
      '👼',
      '🎅',
      '🤶',
      '🧙',
      '🧚',
      '🧛',
      '🧜',
      '🧝',
    ],
  },
  {
    name: '❤️ Cœurs & Symboles',
    emojis: [
      '❤️',
      '🧡',
      '💛',
      '💚',
      '💙',
      '💜',
      '🖤',
      '🤍',
      '🤎',
      '💔',
      '❣️',
      '💕',
      '💞',
      '💓',
      '💗',
      '💖',
      '💘',
      '💝',
      '💟',
      '☮️',
      '✝️',
      '☪️',
      '🕉️',
      '☸️',
      '✡️',
      '🔯',
      '🕎',
      '☯️',
      '☦️',
      '🛐',
      '⛎',
      '♈',
      '♉',
      '♊',
      '♋',
      '♌',
      '♍',
      '♎',
      '♏',
      '♐',
      '♑',
      '♒',
      '♓',
      '🆔',
      '⚛️',
      '🉑',
      '☢️',
      '☣️',
      '📴',
      '📳',
      '🈶',
      '🈚',
      '🈸',
      '🈺',
      '🈷️',
      '✴️',
      '🆚',
      '💮',
      '🉐',
      '㊙️',
      '㊗️',
      '🈴',
      '🈵',
      '🈹',
      '🈲',
      '🅰️',
      '🅱️',
      '🆎',
      '🆑',
      '🅾️',
      '🆘',
      '❌',
      '⭕',
      '🛑',
      '⛔',
      '📛',
      '🚫',
      '💯',
      '💢',
      '♨️',
      '🚷',
      '🚯',
      '🚳',
      '🚱',
      '🔞',
      '📵',
      '🚭',
      '❗',
      '❕',
      '❓',
      '❔',
      '‼️',
      '⁉️',
      '🔅',
      '🔆',
      '〽️',
    ],
  },
  {
    name: '🎉 Fête & Objets',
    emojis: [
      '🎉',
      '🎊',
      '🎈',
      '🎁',
      '🎀',
      '🪅',
      '🪆',
      '🧧',
      '🎏',
      '🎎',
      '🎐',
      '🎑',
      '🧨',
      '✨',
      '🎇',
      '🎆',
      '🕯️',
      '💡',
      '🔦',
      '🏮',
      '🪔',
      '📔',
      '📕',
      '📖',
      '📗',
      '📘',
      '📙',
      '📚',
      '📓',
      '📒',
      '📃',
      '📜',
      '📄',
      '📰',
      '🗞️',
      '📑',
      '🔖',
      '🏷️',
      '💰',
      '💴',
      '💵',
      '💶',
      '💷',
      '💸',
      '💳',
      '🧾',
      '💹',
      '✉️',
      '📧',
      '📨',
      '📩',
      '📤',
      '📥',
      '📦',
      '📫',
      '📪',
      '📬',
      '📭',
      '📮',
      '🗳️',
      '✏️',
      '✒️',
      '🖋️',
      '🖊️',
      '🖌️',
      '🖍️',
      '📝',
      '💼',
      '📁',
      '📂',
      '🗂️',
      '📅',
      '📆',
      '🗒️',
      '🗓️',
      '📇',
      '📈',
      '📉',
      '📊',
      '📋',
      '📌',
      '📍',
      '📎',
      '🖇️',
      '📏',
      '📐',
      '✂️',
      '🗃️',
      '🗄️',
      '🗑️',
      '🔒',
      '🔓',
      '🔏',
      '🔐',
      '🔑',
      '🗝️',
    ],
  },
  {
    name: '🍕 Nourriture',
    emojis: [
      '🍏',
      '🍎',
      '🍐',
      '🍊',
      '🍋',
      '🍌',
      '🍉',
      '🍇',
      '🍓',
      '🫐',
      '🍈',
      '🍒',
      '🍑',
      '🥭',
      '🍍',
      '🥥',
      '🥝',
      '🍅',
      '🍆',
      '🥑',
      '🥦',
      '🥬',
      '🥒',
      '🌶️',
      '🫑',
      '🌽',
      '🥕',
      '🫒',
      '🧄',
      '🧅',
      '🥔',
      '🍠',
      '🥐',
      '🥯',
      '🍞',
      '🥖',
      '🥨',
      '🧀',
      '🥚',
      '🍳',
      '🧈',
      '🥞',
      '🧇',
      '🥓',
      '🥩',
      '🍗',
      '🍖',
      '🌭',
      '🍔',
      '🍟',
      '🍕',
      '🥪',
      '🥙',
      '🧆',
      '🌮',
      '🌯',
      '🫔',
      '🥗',
      '🥘',
      '🫕',
      '🥫',
      '🍝',
      '🍜',
      '🍲',
      '🍛',
      '🍣',
      '🍱',
      '🥟',
      '🦪',
      '🍤',
      '🍙',
      '🍚',
      '🍘',
      '🍥',
      '🥠',
      '🥮',
      '🍢',
      '🍡',
      '🍧',
      '🍨',
      '🍦',
      '🥧',
      '🧁',
      '🍰',
      '🎂',
      '🍮',
      '🍭',
      '🍬',
      '🍫',
      '🍿',
      '🍩',
      '🍪',
      '🌰',
      '🥜',
      '🍯',
      '🥛',
      '🍼',
      '☕',
      '🍵',
      '🧃',
      '🥤',
      '🧋',
      '🍶',
      '🍺',
      '🍻',
      '🥂',
      '🍷',
      '🥃',
      '🍸',
      '🍹',
      '🧉',
      '🍾',
    ],
  },
  {
    name: '🐶 Animaux & Nature',
    emojis: [
      '🐶',
      '🐱',
      '🐭',
      '🐹',
      '🐰',
      '🦊',
      '🐻',
      '🐼',
      '🐨',
      '🐯',
      '🦁',
      '🐮',
      '🐷',
      '🐽',
      '🐸',
      '🐵',
      '🙈',
      '🙉',
      '🙊',
      '🐒',
      '🐔',
      '🐧',
      '🐦',
      '🐤',
      '🐣',
      '🐥',
      '🦆',
      '🦅',
      '🦉',
      '🦇',
      '🐺',
      '🐗',
      '🐴',
      '🦄',
      '🐝',
      '🪱',
      '🐛',
      '🦋',
      '🐌',
      '🐞',
      '🐜',
      '🪰',
      '🪲',
      '🪳',
      '🦟',
      '🦗',
      '🕷️',
      '🕸️',
      '🦂',
      '🐢',
      '🐍',
      '🦎',
      '🦖',
      '🦕',
      '🐙',
      '🦑',
      '🦐',
      '🦞',
      '🦀',
      '🐡',
      '🐠',
      '🐟',
      '🐬',
      '🐳',
      '🐋',
      '🦈',
      '🐊',
      '🐅',
      '🐆',
      '🦓',
      '🦍',
      '🦧',
      '🐘',
      '🦣',
      '🦛',
      '🦏',
      '🐪',
      '🐫',
      '🦒',
      '🦘',
      '🦬',
      '🐃',
      '🐂',
      '🐄',
      '🐎',
      '🐖',
      '🐏',
      '🐑',
      '🦙',
      '🐐',
      '🦌',
      '🐕',
      '🐩',
      '🦮',
      '🐕‍🦺',
      '🐈',
      '🐈‍⬛',
      '🪶',
      '🐓',
      '🦃',
      '🦚',
      '🦜',
      '🦢',
      '🦩',
      '🕊️',
      '🐇',
      '🦝',
      '🦨',
      '🦡',
      '🦫',
      '🦦',
      '🦥',
      '🐁',
      '🐀',
      '🐿️',
      '🦔',
      '🌲',
      '🌳',
      '🌴',
      '🌵',
      '🌾',
      '🌿',
      '☘️',
      '🍀',
      '🍁',
      '🍂',
      '🍃',
      '🌺',
      '🌻',
      '🌹',
      '🌷',
      '🌸',
      '💐',
      '🌼',
      '🌞',
      '🌝',
      '🌛',
      '🌜',
      '⭐',
      '🌟',
      '✨',
      '☀️',
      '🌤️',
      '⛅',
      '🌥️',
      '☁️',
      '🌦️',
      '🌧️',
      '⛈️',
      '🌩️',
      '🌨️',
      '❄️',
      '☃️',
      '⛄',
      '🌬️',
      '💨',
      '💧',
      '💦',
      '☂️',
      '☔',
    ],
  },
  {
    name: '⚽ Sports & Loisirs',
    emojis: [
      '⚽',
      '🏀',
      '🏈',
      '⚾',
      '🥎',
      '🎾',
      '🏐',
      '🏉',
      '🥏',
      '🎱',
      '🪀',
      '🏓',
      '🏸',
      '🏒',
      '🏑',
      '🥍',
      '🏏',
      '🪃',
      '🥅',
      '⛳',
      '🪁',
      '🏹',
      '🎣',
      '🤿',
      '🥊',
      '🥋',
      '🎽',
      '🛹',
      '🛼',
      '🛷',
      '⛸️',
      '🥌',
      '🎿',
      '⛷️',
      '🏂',
      '🪂',
      '🏋️',
      '🤼',
      '🤸',
      '⛹️',
      '🤺',
      '🤾',
      '🏌️',
      '🏇',
      '🧘',
      '🏄',
      '🏊',
      '🤽',
      '🚣',
      '🧗',
      '🚵',
      '🚴',
      '🏆',
      '🥇',
      '🥈',
      '🥉',
      '🏅',
      '🎖️',
      '🏵️',
      '🎗️',
      '🎫',
      '🎟️',
      '🎪',
      '🤹',
      '🎭',
      '🩰',
      '🎨',
      '🎬',
      '🎤',
      '🎧',
      '🎼',
      '🎹',
      '🥁',
      '🪘',
      '🎷',
      '🎺',
      '🎸',
      '🪕',
      '🎻',
      '🎲',
      '♟️',
      '🎯',
      '🎳',
      '🎮',
      '🎰',
      '🧩',
    ],
  },
  {
    name: '🎵 Musique & Rock',
    emojis: [
      '🎸',
      '🎵',
      '🎶',
      '🎤',
      '🥁',
      '🎹',
      '🎷',
      '🎺',
      '🤘',
      '🔊',
      '🎼',
      '🎧',
      '🎻',
      '🪗',
      '🎙️',
      '🔉',
      '📻',
      '🪘',
      '🎚️',
      '🪇',
      '🔈',
      '🔇',
      '📢',
      '📣',
      '🎬',
      '🎥',
      '📹',
      '📷',
      '📸',
      '💿',
      '📀',
      '💽',
      '💾',
      '🎼',
      '🎶',
      '🎵',
      '🎼',
      '🎧',
      '🎙️',
      '🎚️',
      '🎛️',
      '🎤',
      '🎥',
      '🎦',
      '🎬',
      '📽️',
      '🎞️',
      '📺',
    ],
  },
  {
    name: '🏗️ Travail',
    emojis: [
      '🚛',
      '🚜',
      '🏗️',
      '🔧',
      '🔨',
      '⚙️',
      '🛠️',
      '📋',
      '📦',
      '📐',
      '🪛',
      '🔩',
      '💡',
      '✅',
      '❌',
      '⚠️',
      '📌',
      '🗓️',
      '📞',
      '💼',
      '🏢',
      '🏭',
      '🏬',
      '🏦',
      '🏪',
      '🏫',
      '🏨',
      '🏥',
      '⛑️',
      '🥽',
      '🦺',
      '👷',
      '🚧',
      '🚦',
      '🚥',
      '🛑',
      '⛔',
      '🚫',
      '⚡',
      '🔌',
      '🔋',
      '💻',
      '🖥️',
      '🖨️',
      '⌨️',
      '🖱️',
      '🖲️',
      '📱',
      '☎️',
      '📠',
      '📟',
      '⏰',
      '⏱️',
      '⏲️',
      '🕰️',
      '⌛',
      '⏳',
      '📡',
      '🛰️',
      '⚗️',
      '🧪',
      '🧫',
      '🧬',
      '🔬',
      '🔭',
      '📞',
      '☎️',
      '📟',
      '📠',
      '🔍',
      '🔎',
      '🕯️',
      '💡',
      '🔦',
      '🏮',
      '🪔',
    ],
  },
  {
    name: '🚗 Voyages & Transports',
    emojis: [
      '🚗',
      '🚕',
      '🚙',
      '🚌',
      '🚎',
      '🏎️',
      '🚓',
      '🚑',
      '🚒',
      '🚐',
      '🛻',
      '🚚',
      '🚛',
      '🚜',
      '🏍️',
      '🛵',
      '🚲',
      '🛴',
      '🛹',
      '🛼',
      '🚨',
      '🚔',
      '🚍',
      '🚘',
      '🚖',
      '🚡',
      '🚠',
      '🚟',
      '🚃',
      '🚋',
      '🚞',
      '🚝',
      '🚄',
      '🚅',
      '🚈',
      '🚂',
      '🚆',
      '🚇',
      '🚊',
      '🚉',
      '✈️',
      '🛫',
      '🛬',
      '🛩️',
      '💺',
      '🛰️',
      '🚀',
      '🛸',
      '🚁',
      '🛶',
      '⛵',
      '🚤',
      '🛥️',
      '🛳️',
      '⛴️',
      '🚢',
      '⚓',
      '⛽',
      '🚧',
      '🚦',
      '🚥',
      '🚏',
      '🗺️',
      '🗿',
      '🗽',
      '🗼',
      '🏰',
      '🏯',
      '🏟️',
      '🎡',
      '🎢',
      '🎠',
      '⛲',
      '⛱️',
      '🏖️',
      '🏝️',
      '🏜️',
      '🌋',
      '⛰️',
      '🏔️',
      '🗻',
      '🏕️',
      '⛺',
      '🛖',
      '🏠',
      '🏡',
      '🏘️',
      '🏚️',
      '🏗️',
      '🏭',
      '🏢',
      '🏬',
      '🏣',
      '🏤',
      '🏥',
      '🏦',
    ],
  },
  {
    name: '🏳️ Drapeaux',
    emojis: [
      '🇫🇷',
      '🇧🇪',
      '🇨🇭',
      '🇨🇦',
      '🇺🇸',
      '🇬🇧',
      '🇩🇪',
      '🇪🇸',
      '🇮🇹',
      '🇵🇹',
      '🇳🇱',
      '🇸🇪',
      '🇳🇴',
      '🇩🇰',
      '🇫🇮',
      '🇮🇪',
      '🇦🇹',
      '🇬🇷',
      '🇵🇱',
      '🇨🇿',
      '🇭🇺',
      '🇷🇴',
      '🇧🇬',
      '🇸🇰',
      '🇸🇮',
      '🇭🇷',
      '🇷🇸',
      '🇧🇦',
      '🇦🇱',
      '🇲🇰',
      '🇲🇹',
      '🇮🇸',
      '🇱🇺',
      '🇱🇮',
      '🇲🇨',
      '🇸🇲',
      '🇻🇦',
      '🇦🇩',
      '🇷🇺',
      '🇺🇦',
      '🇧🇾',
      '🇹🇷',
      '🇮🇱',
      '🇵🇸',
      '🇸🇦',
      '🇦🇪',
      '🇮🇷',
      '🇮🇶',
      '🇯🇴',
      '🇱🇧',
      '🇸🇾',
      '🇾🇪',
      '🇴🇲',
      '🇰🇼',
      '🇧🇭',
      '🇶🇦',
      '🇪🇬',
      '🇲🇦',
      '🇹🇳',
      '🇩🇿',
      '🇱🇾',
      '🇸🇩',
      '🇸🇸',
      '🇸🇴',
      '🇰🇪',
      '🇹🇿',
      '🇺🇬',
      '🇷🇼',
      '🇧🇮',
      '🇿🇦',
      '🇳🇬',
      '🇬🇭',
      '🇨🇮',
      '🇸🇳',
      '🇲🇱',
      '🇧🇫',
      '🇳🇪',
      '🇹🇩',
      '🇨🇲',
      '🇬🇦',
      '🇨🇬',
      '🇨🇩',
      '🇦🇴',
      '🇿🇲',
      '🇿🇼',
      '🇲🇿',
      '🇲🇬',
      '🇲🇺',
      '🇸🇨',
      '🇮🇳',
      '🇨🇳',
      '🇯🇵',
      '🇰🇷',
      '🇰🇵',
      '🇻🇳',
      '🇹🇭',
      '🇱🇦',
      '🇰🇭',
      '🇲🇾',
      '🇸🇬',
      '🇮🇩',
      '🇵🇭',
      '🇹🇱',
      '🇧🇳',
      '🇲🇲',
      '🇧🇩',
      '🇳🇵',
      '🇧🇹',
      '🇱🇰',
      '🇲🇻',
      '🇵🇰',
      '🇦🇫',
      '🇺🇿',
      '🇰🇬',
      '🇹🇯',
      '🇹🇲',
      '🇰🇿',
      '🇲🇳',
      '🇦🇺',
      '🇳🇿',
      '🇵🇬',
      '🇫🇯',
      '🇼🇸',
      '🇹🇴',
      '🇲🇽',
      '🇬🇹',
      '🇧🇿',
      '🇸🇻',
      '🇭🇳',
      '🇳🇮',
      '🇨🇷',
      '🇵🇦',
      '🇨🇺',
      '🇩🇴',
      '🇭🇹',
      '🇯🇲',
      '🇹🇹',
      '🇧🇷',
      '🇦🇷',
      '🇺🇾',
      '🇵🇾',
      '🇨🇱',
      '🇧🇴',
      '🇵🇪',
      '🇪🇨',
      '🇨🇴',
      '🇻🇪',
      '🇬🇾',
      '🇸🇷',
      '🏳️',
      '🏴',
      '🏳️‍🌈',
      '🏳️‍⚧️',
      '🏴‍☠️',
      '🚩',
    ],
  },
];

const formatMsgTime = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  if (isToday(d)) return format(d, 'HH:mm');
  if (isYesterday(d)) return 'Hier ' + format(d, 'HH:mm');
  return format(d, 'dd/MM HH:mm');
};

const formatConvTime = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isToday(d)) return format(d, 'HH:mm');
  if (isYesterday(d)) return 'Hier';
  return format(d, 'dd/MM', { locale: fr });
};

const formatDateSeparator = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  if (isToday(d)) return "Aujourd'hui";
  if (isYesterday(d)) return 'Hier';
  return format(d, 'EEEE d MMMM', { locale: fr });
};

const getInitials = (name) => {
  if (!name) return '?';
  return name
    .split(' ')
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
};

// Couleur stable dérivée du nom (hash déterministe → même couleur pour un même
// interlocuteur d'une session à l'autre).
const getAvatarColor = (name) => {
  if (!name) return AVATAR_COLORS[0];
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
};

const formatFileSize = (bytes) => {
  if (bytes < 1024) return bytes + ' o';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' Ko';
  return (bytes / 1048576).toFixed(1) + ' Mo';
};

const areConversationsEquivalent = (prev, next) => {
  if (prev === next) return true;
  if (!Array.isArray(prev) || !Array.isArray(next)) return false;
  if (prev.length !== next.length) return false;

  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (!a || !b) return false;
    if (a.id !== b.id) return false;
    if (a.unread_count !== b.unread_count) return false;
    if (a.last_message !== b.last_message) return false;
    if (a.last_message_at !== b.last_message_at) return false;
    if (a.last_message_sender !== b.last_message_sender) return false;
    if (a.display_name !== b.display_name) return false;
  }

  return true;
};

const MessagingPanel = ({ isOpen, onClose, currentUser }) => {
  const [conversations, setConversations] = useState([]);
  const [activeConversation, setActiveConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  const [_loading, setLoading] = useState(false);
  const [showNewConv, setShowNewConv] = useState(false);
  const [allUsers, setAllUsers] = useState([]);
  const [selectedUserId, setSelectedUserId] = useState(null);
  const [showInvite, setShowInvite] = useState(false);
  const [inviteSelectedIds, setInviteSelectedIds] = useState([]);
  const [inviteBusy, setInviteBusy] = useState(false);
  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const textareaRef = useRef(null);
  const pollRef = useRef(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [emojiCategory, setEmojiCategory] = useState(0);
  const [sseReady, setSseReady] = useState(false);
  const activeConversationRef = useRef(null);
  const conversationsRef = useRef([]);
  const convRefreshTimerRef = useRef(null);
  const lastConvRefreshRef = useRef(0);
  const readReceiptTimerRef = useRef(null);
  const pendingReadConvRef = useRef(null);
  const lastNewMessageEventRef = useRef(0);
  const toast = useToast();

  // Charger les conversations
  const loadConversations = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getConversations();
      setConversations((prev) => (areConversationsEquivalent(prev, data) ? prev : data));
    } catch (err) {
      console.error('Erreur chargement conversations:', err);
      toast.error('Impossible de charger les conversations.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  // Charger les messages d'une conversation
  const loadMessages = useCallback(
    async (convId, { markAsRead = true } = {}) => {
      try {
        const data = await api.getMessages(convId);
        setMessages(data);
        if (!markAsRead) return;
        // Marquer comme lu
        await api.markConversationRead(convId);
        // Mettre à jour le compteur de la conversation
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, unread_count: 0 } : c)),
        );
      } catch (err) {
        console.error('Erreur chargement messages:', err);
        toast.error('Impossible de charger les messages.');
      }
    },
    [toast],
  );

  const updateConversationIfChanged = useCallback((conversationId, mutate) => {
    setConversations((prev) => {
      const idx = prev.findIndex((c) => Number(c.id) === Number(conversationId));
      if (idx === -1) return prev;

      const current = prev[idx];
      const next = mutate(current);
      if (!next || next === current) return prev;

      const unchanged =
        next.unread_count === current.unread_count &&
        next.last_message === current.last_message &&
        next.last_message_at === current.last_message_at &&
        next.last_message_sender === current.last_message_sender;
      if (unchanged) return prev;

      const rest = [...prev.slice(0, idx), ...prev.slice(idx + 1)];
      return [next, ...rest];
    });
  }, []);

  const scheduleConversationsRefresh = useCallback(() => {
    const now = Date.now();
    const elapsed = now - lastConvRefreshRef.current;
    const runRefresh = () => {
      lastConvRefreshRef.current = Date.now();
      loadConversations();
    };

    if (elapsed >= CONVERSATIONS_REFRESH_MIN_MS) {
      if (convRefreshTimerRef.current) {
        clearTimeout(convRefreshTimerRef.current);
        convRefreshTimerRef.current = null;
      }
      runRefresh();
      return;
    }

    if (!convRefreshTimerRef.current) {
      convRefreshTimerRef.current = setTimeout(() => {
        convRefreshTimerRef.current = null;
        runRefresh();
      }, CONVERSATIONS_REFRESH_MIN_MS - elapsed);
    }
  }, [loadConversations]);

  // Un flux de messages ne doit pas écrire un accusé de lecture par message.
  const scheduleMarkConversationRead = useCallback((convId) => {
    if (!convId) return;
    pendingReadConvRef.current = convId;
    if (readReceiptTimerRef.current) return;

    readReceiptTimerRef.current = setTimeout(() => {
      const targetConvId = pendingReadConvRef.current;
      pendingReadConvRef.current = null;
      readReceiptTimerRef.current = null;
      if (!targetConvId) return;
      api.markConversationRead(targetConvId).catch(() => {});
    }, READ_RECEIPT_DEBOUNCE_MS);
  }, []);

  // Ouvrir quand isOpen change
  useEffect(() => {
    if (isOpen) {
      loadConversations();
    } else {
      setActiveConversation(null);
      setMessages([]);
    }
  }, [isOpen, loadConversations]);

  useEffect(() => {
    activeConversationRef.current = activeConversation;
  }, [activeConversation]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  // Flux SSE partagé : on s'abonne au lieu de scrutation périodique.
  useEffect(() => {
    if (!isOpen) {
      setSseReady(false);
      return undefined;
    }

    const unsubscribe = subscribeMessaging({
      onStatus: (status) => setSseReady(status === 'open'),
      onNewMessage: (data) => {
        const currentConv = activeConversationRef.current;
        const targetConvId = Number(data?.conversation_id);
        lastNewMessageEventRef.current = Date.now();

        if (!Number.isFinite(targetConvId)) {
          scheduleConversationsRefresh();
          return;
        }

        const known = conversationsRef.current.some((c) => Number(c.id) === targetConvId);
        const isActive = Boolean(currentConv) && Number(currentConv.id) === targetConvId;

        if (!known) {
          scheduleConversationsRefresh();
        } else {
          updateConversationIfChanged(targetConvId, (current) => ({
            ...current,
            last_message: data.content,
            last_message_at: data.created_at,
            last_message_sender: data.sender_name,
            unread_count: isActive ? 0 : current.unread_count || 0,
          }));
        }

        if (!isActive) return;

        if (data?.id) {
          setMessages((prev) => {
            if (prev.some((m) => Number(m.id) === Number(data.id))) return prev;
            return [
              ...prev,
              {
                id: data.id,
                conversation_id: data.conversation_id,
                sender_id: data.sender_id,
                sender_name: data.sender_name,
                content: data.content,
                type: data.type || 'text',
                created_at: data.created_at,
                attachments: Array.isArray(data.attachments) ? data.attachments : [],
              },
            ];
          });
        } else {
          loadMessages(currentConv.id, { markAsRead: false });
        }
        scheduleMarkConversationRead(currentConv.id);
      },
      onUnread: (parsed) => {
        if (parsed && Number.isFinite(Number(parsed.conversation_id))) {
          const targetConvId = Number(parsed.conversation_id);
          const nextUnread = Number.isFinite(Number(parsed.conversation_unread))
            ? Number(parsed.conversation_unread)
            : 0;
          updateConversationIfChanged(targetConvId, (current) => ({
            ...current,
            unread_count: nextUnread,
          }));
          return;
        }

        // L'API envoie unread_update juste après new_message : on évite un
        // second rafraîchissement de la liste pour un même événement.
        if (Date.now() - lastNewMessageEventRef.current < NEW_MESSAGE_CORRELATION_MS) return;
        scheduleConversationsRefresh();
      },
    });

    return () => {
      unsubscribe();
      setSseReady(false);
      if (convRefreshTimerRef.current) {
        clearTimeout(convRefreshTimerRef.current);
        convRefreshTimerRef.current = null;
      }
      if (readReceiptTimerRef.current) {
        clearTimeout(readReceiptTimerRef.current);
        readReceiptTimerRef.current = null;
      }
      pendingReadConvRef.current = null;
    };
  }, [
    isOpen,
    loadMessages,
    scheduleConversationsRefresh,
    scheduleMarkConversationRead,
    updateConversationIfChanged,
  ]);

  // Repli polling : seulement si le flux n'est pas (ou plus) ouvert.
  useEffect(() => {
    if (!isOpen || sseReady) return undefined;

    pollRef.current = setInterval(() => {
      scheduleConversationsRefresh();
      if (activeConversationRef.current) {
        loadMessages(activeConversationRef.current.id, { markAsRead: false });
      }
    }, FALLBACK_POLL_MS);

    return () => {
      clearInterval(pollRef.current);
      pollRef.current = null;
    };
  }, [isOpen, sseReady, loadMessages, scheduleConversationsRefresh]);

  // Scroll auto en bas quand nouveaux messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Obtenir le nom de la conversation
  const getConversationName = (conv) => {
    if (conv.title) return conv.title;
    if (conv.type === 'direct' && conv.participants) {
      const other = conv.participants.find((p) => p.id !== currentUser?.id);
      return other?.name || 'Conversation';
    }
    return conv.participants?.map((p) => p.name).join(', ') || 'Conversation';
  };

  // Envoyer un message
  const handleSend = async () => {
    if (!inputText.trim() || !activeConversation) return;
    const text = inputText.trim();
    setInputText('');

    try {
      const msg = await api.sendMessage(activeConversation.id, text);
      setMessages((prev) => [...prev, msg]);
      // Mettre à jour le last_message dans la liste
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversation.id
            ? {
                ...c,
                last_message: text,
                last_message_at: msg.created_at,
                last_message_sender: currentUser?.name,
              }
            : c,
        ),
      );
    } catch (err) {
      console.error('Erreur envoi message:', err);
      toast.error("Impossible d'envoyer le message.");
      setInputText(text);
    }
  };

  // Envoyer un fichier
  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeConversation) return;
    e.target.value = '';

    try {
      const reader = new FileReader();
      reader.onload = async () => {
        const base64 = reader.result.split(',')[1];
        const msg = await api.sendFileMessage(activeConversation.id, file.name, base64, file.type);
        setMessages((prev) => [...prev, msg]);
      };
      reader.readAsDataURL(file);
    } catch (err) {
      console.error('Erreur envoi fichier:', err);
      toast.error("Impossible d'envoyer le fichier.");
    }
  };

  // Créer une nouvelle conversation
  const handleNewConversation = async () => {
    if (!selectedUserId) return;
    try {
      const result = await api.createConversation('direct', null, [selectedUserId]);
      setShowNewConv(false);
      setSelectedUserId(null);
      await loadConversations();
      // Ouvrir la conversation créée
      const conv = (await api.getConversations()).find((c) => c.id === result.id);
      if (conv) {
        setActiveConversation(conv);
        await loadMessages(conv.id);
      }
    } catch (err) {
      console.error('Erreur création conversation:', err);
      toast.error('Impossible de créer la conversation.');
    }
  };

  // Charger les utilisateurs pour le modal de nouvelle conversation
  const openNewConvModal = async () => {
    try {
      const users = await api.request('/users/names');
      setAllUsers(users.filter((u) => u.id !== currentUser?.id));
      setShowNewConv(true);
    } catch (err) {
      console.error('Erreur chargement utilisateurs:', err);
      toast.error('Impossible de charger les utilisateurs.');
    }
  };

  // Modal invitation : charger les users qui ne sont pas déjà participants
  const openInviteModal = async () => {
    if (!activeConversation) return;
    try {
      const users = await api.request('/users/names');
      const participantIds = new Set(
        (activeConversation.participants || []).map((p) => p.user_id ?? p.id),
      );
      // On exclut l'utilisateur courant et les participants existants.
      participantIds.add(currentUser?.id);
      setAllUsers(users.filter((u) => !participantIds.has(u.id)));
      setInviteSelectedIds([]);
      setShowInvite(true);
    } catch (err) {
      console.error('Erreur chargement utilisateurs:', err);
      toast.error('Impossible de charger les utilisateurs.');
    }
  };

  const toggleInviteSelected = (id) => {
    setInviteSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleInviteConfirm = async () => {
    if (!activeConversation || inviteSelectedIds.length === 0) return;
    setInviteBusy(true);
    try {
      const res = await api.addConversationParticipants(activeConversation.id, inviteSelectedIds);
      toast.success(
        `${res.added} participant(s) ajouté(s)${res.upgradedToGroup ? ' — conversation devenue groupe' : ''}.`,
      );
      setShowInvite(false);
      setInviteSelectedIds([]);
      await loadConversations();
      await loadMessages(activeConversation.id);
    } catch (err) {
      toast.error(err?.response?.data?.error || err.message || "Erreur lors de l'invitation");
    } finally {
      setInviteBusy(false);
    }
  };

  // Touche Entrée pour envoyer
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Insérer des séparateurs de date
  const messagesWithDates = () => {
    const result = [];
    let lastDate = null;
    for (const msg of messages) {
      const msgDate = new Date(msg.created_at).toDateString();
      if (msgDate !== lastDate) {
        result.push({ type: 'date', date: msg.created_at });
        lastDate = msgDate;
      }
      result.push({ type: 'message', ...msg });
    }
    return result;
  };

  if (!isOpen) return null;

  return (
    <>
      <div className="messaging-backdrop" onClick={onClose} />
      <div
        className={`messaging-panel ${isOpen ? 'open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Messages"
      >
        <div className="msg-header">
          <h3>
            <MessageSquare size={18} /> Messages
          </h3>
          <div className="msg-header-actions">
            <Tooltip content="Nouveau message" position="bottom">
              <Button
                variant="ghost"
                iconOnly
                className="msg-header-btn"
                onClick={openNewConvModal}
              >
                <Plus size={16} />
              </Button>
            </Tooltip>
            <Tooltip content="Fermer" position="bottom">
              <Button variant="ghost" iconOnly className="msg-header-btn" onClick={onClose}>
                <X size={16} />
              </Button>
            </Tooltip>
          </div>
        </div>

        {!activeConversation ? (
          /* ═══ Liste des conversations ═══ */
          <div className="msg-conversation-list">
            {conversations.length === 0 ? (
              <EmptyState
                icon={<MessageSquare size={40} />}
                title="Aucune conversation"
                description="Cliquez sur + pour démarrer"
              />
            ) : (
              conversations.map((conv) => (
                <div
                  key={conv.id}
                  className="msg-conv-item"
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setActiveConversation(conv);
                    loadMessages(conv.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveConversation(conv);
                      loadMessages(conv.id);
                    }
                  }}
                >
                  <div className="msg-conv-avatar">
                    {conv.type === 'group' ? (
                      <Users size={16} />
                    ) : (
                      getInitials(getConversationName(conv))
                    )}
                  </div>
                  <div className="msg-conv-info">
                    <div className="msg-conv-name">{getConversationName(conv)}</div>
                    <div className="msg-conv-last">
                      {conv.last_message_sender &&
                      conv.last_message_sender !== getConversationName(conv)
                        ? `${conv.last_message_sender.split(' ')[0]}: `
                        : ''}
                      {conv.last_message || 'Nouvelle conversation'}
                    </div>
                  </div>
                  <div className="msg-conv-meta">
                    <span className="msg-conv-time">{formatConvTime(conv.last_message_at)}</span>
                    {conv.unread_count > 0 && (
                      <span className="msg-unread-badge">
                        {conv.unread_count > 9 ? '9+' : conv.unread_count}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          /* ═══ Vue chat ═══ */
          <div className="msg-chat-view">
            <div className="msg-chat-header">
              <Button
                variant="ghost"
                iconOnly
                className="msg-back-btn"
                onClick={() => {
                  setActiveConversation(null);
                  setMessages([]);
                }}
              >
                <ArrowLeft size={18} />
              </Button>
              <span className="msg-chat-title">{getConversationName(activeConversation)}</span>
              <Tooltip content="Inviter des participants">
                <Button
                  variant="ghost"
                  iconOnly
                  className="msg-chat-invite-btn"
                  onClick={openInviteModal}
                  aria-label="Inviter des participants"
                >
                  <UserPlus size={18} />
                </Button>
              </Tooltip>
            </div>

            <div className="msg-messages">
              {messagesWithDates().map((item, i) => {
                if (item.type === 'date') {
                  return (
                    <div key={`date-${i}`} className="msg-date-separator">
                      <span>{formatDateSeparator(item.date)}</span>
                    </div>
                  );
                }

                const isSent = item.sender_id === currentUser?.id;
                const senderLabel = isSent
                  ? currentUser?.name || currentUser?.email || 'Moi'
                  : item.sender_name;
                const avatarColor = getAvatarColor(senderLabel);

                return (
                  <div
                    key={item.id}
                    className={`msg-bubble-wrapper ${isSent ? 'sent' : 'received'}`}
                  >
                    <div
                      className="msg-bubble-avatar"
                      style={{ background: avatarColor }}
                      title={senderLabel}
                      aria-label={senderLabel}
                    >
                      {getInitials(senderLabel)}
                    </div>
                    <div className="msg-bubble-content">
                      {!isSent && <span className="msg-sender-name">{item.sender_name}</span>}
                      <div className="msg-bubble">
                        {item.type === 'text' && item.content}
                        {item.type === 'image' && item.attachments?.[0] && (
                          <>
                            <img
                              src={`${API_BASE_URL.replace('/api', '')}/messaging-uploads/${item.attachments[0].filename}`}
                              alt={item.attachments[0].original_name}
                              loading="lazy"
                              className="msg-image-preview"
                              onClick={() =>
                                window.open(
                                  `${API_BASE_URL.replace('/api', '')}/messaging-uploads/${item.attachments[0].filename}`,
                                  '_blank',
                                )
                              }
                            />
                          </>
                        )}
                        {(item.type === 'file' || item.type === 'video') &&
                          item.attachments?.[0] && (
                            <a
                              href={`${API_BASE_URL.replace('/api', '')}/messaging-uploads/${item.attachments[0].filename}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="msg-attachment"
                            >
                              {item.type === 'video' ? <Image size={14} /> : <File size={14} />}
                              <span className="msg-attachment-name">
                                {item.attachments[0].original_name}
                              </span>
                              <span className="msg-attachment-size">
                                {formatFileSize(item.attachments[0].size)}
                              </span>
                              <Download size={12} />
                            </a>
                          )}
                      </div>
                      <span className="msg-bubble-time">{formatMsgTime(item.created_at)}</span>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            <div className="msg-input-area">
              <Tooltip content="Joindre un fichier">
                <Button
                  variant="ghost"
                  iconOnly
                  className="msg-attach-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Paperclip size={18} />
                </Button>
              </Tooltip>
              <Input
                ref={fileInputRef}
                type="file"
                hidden
                onChange={handleFileSelect}
                accept="*/*"
              />
              <Tooltip content="Emojis">
                <Button
                  variant="ghost"
                  iconOnly
                  className={`msg-emoji-btn${showEmojiPicker ? ' active' : ''}`}
                  onClick={() => setShowEmojiPicker((v) => !v)}
                >
                  <Smile size={18} />
                </Button>
              </Tooltip>
              {showEmojiPicker && (
                <div className="msg-emoji-picker">
                  <div className="msg-emoji-tabs">
                    {EMOJI_CATEGORIES.map((cat, i) => (
                      <Button
                        variant="ghost"
                        key={i}
                        className={`msg-emoji-tab${emojiCategory === i ? ' active' : ''}`}
                        onClick={() => setEmojiCategory(i)}
                      >
                        {cat.name.split(' ')[0]}
                      </Button>
                    ))}
                  </div>
                  <div className="msg-emoji-grid">
                    {EMOJI_CATEGORIES[emojiCategory].emojis.map((emoji, i) => (
                      <Button
                        variant="ghost"
                        key={i}
                        className="msg-emoji-item"
                        onClick={() => {
                          setInputText((prev) => prev + emoji);
                          textareaRef.current?.focus();
                        }}
                      >
                        {emoji}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <Textarea
                ref={textareaRef}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Écrire un message…"
                aria-label="Écrire un message"
                rows={1}
              />
              <Tooltip content="Envoyer">
                <Button
                  variant="ghost"
                  iconOnly
                  className="msg-send-btn"
                  onClick={handleSend}
                  disabled={!inputText.trim()}
                >
                  <Send size={16} />
                </Button>
              </Tooltip>
            </div>
          </div>
        )}
      </div>

      {/* Modal nouvelle conversation */}
      <Modal open={showNewConv} onClose={() => setShowNewConv(false)} size="sm">
        <ModalHeader onClose={() => setShowNewConv(false)}>Nouveau message</ModalHeader>
        <ModalBody>
          <div className="msg-user-list">
            {allUsers.map((user) => (
              <div
                key={user.id}
                className={`msg-user-option ${selectedUserId === user.id ? 'selected' : ''}`}
                onClick={() => setSelectedUserId(user.id)}
              >
                <div className="msg-user-option-avatar">{getInitials(user.name)}</div>
                <span className="msg-user-option-name">{user.name}</span>
              </div>
            ))}
            {allUsers.length === 0 && <p className="msg-empty">Aucun autre utilisateur</p>}
          </div>
          <div className="msg-new-actions">
            <Button
              variant="ghost"
              onClick={() => {
                setShowNewConv(false);
                setSelectedUserId(null);
              }}
            >
              Annuler
            </Button>
            <Button variant="primary" onClick={handleNewConversation} disabled={!selectedUserId}>
              Démarrer
            </Button>
          </div>
        </ModalBody>
      </Modal>

      {/* Modal Inviter des participants */}
      <Modal open={showInvite} onClose={() => setShowInvite(false)} size="sm">
        <ModalHeader onClose={() => setShowInvite(false)}>Inviter des participants</ModalHeader>
        <ModalBody>
          <div className="msg-user-list">
            {allUsers.map((user) => (
              <div
                key={user.id}
                className={`msg-user-option ${inviteSelectedIds.includes(user.id) ? 'selected' : ''}`}
                onClick={() => toggleInviteSelected(user.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toggleInviteSelected(user.id);
                  }
                }}
              >
                <div className="msg-user-option-avatar">{getInitials(user.name)}</div>
                <span className="msg-user-option-name">{user.name}</span>
                {inviteSelectedIds.includes(user.id) && (
                  <span className="msg-user-option-check">✓</span>
                )}
              </div>
            ))}
            {allUsers.length === 0 && (
              <p className="msg-empty">Tous les utilisateurs sont déjà participants.</p>
            )}
          </div>
          <div className="msg-new-actions">
            <Button
              variant="ghost"
              onClick={() => {
                setShowInvite(false);
                setInviteSelectedIds([]);
              }}
              disabled={inviteBusy}
            >
              Annuler
            </Button>
            <Button
              variant="primary"
              onClick={handleInviteConfirm}
              disabled={inviteBusy || inviteSelectedIds.length === 0}
            >
              {inviteBusy ? 'Ajout…' : `Ajouter (${inviteSelectedIds.length})`}
            </Button>
          </div>
        </ModalBody>
      </Modal>
    </>
  );
};

export default MessagingPanel;
