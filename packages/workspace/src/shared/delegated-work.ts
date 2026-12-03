import type { AgentState, Conversation, Message } from './contracts.js'

export type Delivery = Message & { delivery: NonNullable<Message['delivery']> }

export function deliveryState(conversation: Conversation, id: string) {
  return conversation.messages.find(message => message.id === id && message.role === 'assistant' && message.delivery)?.delivery
}

export function deliveryInbox(conversation: Conversation) {
  const adjustments = new Map<string, { text: string; queued: boolean }>()
  const entries: { message: Delivery; request?: Message }[] = []
  let request: Message | undefined
  for (const message of conversation.messages) {
    if (message.role === 'user') {
      request = message
      if (message.adjustsDeliveryId) adjustments.set(message.adjustsDeliveryId, { text: message.text, queued: false })
    } else if (message.delivery) entries.push({ message: { ...message, delivery: message.delivery }, request })
  }
  for (const message of conversation.queue ?? []) {
    if (message.adjustsDeliveryId) adjustments.set(message.adjustsDeliveryId, { text: message.text, queued: true })
  }
  return { entries: entries.reverse(), adjustments, request }
}

export function delegatedAttention(conversation: Conversation, agent?: AgentState) {
  const { entries, adjustments } = deliveryInbox(conversation)
  return Number(!!agent?.approval) + Number(agent?.status === 'error') + entries.filter(({ message }) => !message.delivery.reviewedAt && !adjustments.has(message.id)).length
}
