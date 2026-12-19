FROM eclipse-temurin:21-jdk-alpine AS builder
WORKDIR /app
COPY pom.xml ./
COPY src ./src
RUN apk add --no-cache maven && mvn -B clean package -DskipTests

FROM eclipse-temurin:21-jre-alpine AS runner
WORKDIR /app
RUN addgroup -S appgroup && adduser -S appuser -G appgroup \
    && mkdir -p /app/data/object-storage /app/logs \
    && chown -R appuser:appgroup /app
COPY --from=builder /app/target/*.jar app.jar
USER appuser:appgroup
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD wget -qO- http://localhost:4000/api/v1/health || exit 1
ENTRYPOINT ["java", "-jar", "app.jar"]
