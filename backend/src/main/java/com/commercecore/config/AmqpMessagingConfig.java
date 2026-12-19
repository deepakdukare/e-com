package com.commercecore.config;

import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.support.converter.Jackson2JsonMessageConverter;
import org.springframework.amqp.support.converter.MessageConverter;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Spring AMQP topology for asynchronous domain event distribution (RabbitMQ topic exchange,
 * durable order-event queue, and JSON serialization via Jackson).
 */
@Configuration
public class AmqpMessagingConfig {

    public static final String EVENTS_EXCHANGE = "commercecore.events";
    public static final String ORDER_EVENTS_QUEUE = "commercecore.order.events";
    public static final String ORDER_EVENTS_ROUTING_KEY = "order.#";

    @Bean
    public TopicExchange domainEventsExchange() {
        return new TopicExchange(EVENTS_EXCHANGE, true, false);
    }

    @Bean
    public Queue orderEventsQueue() {
        return new Queue(ORDER_EVENTS_QUEUE, true);
    }

    @Bean
    public Binding orderEventsBinding(Queue orderEventsQueue, TopicExchange domainEventsExchange) {
        return BindingBuilder.bind(orderEventsQueue).to(domainEventsExchange).with(ORDER_EVENTS_ROUTING_KEY);
    }

    @Bean
    public MessageConverter amqpMessageConverter() {
        return new Jackson2JsonMessageConverter();
    }
}
