package org.parsedock.security;

import jakarta.servlet.DispatcherType;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;

@Configuration
@EnableWebSecurity
@Profile("mock")
public class MockSecurityConfig {

    @Bean
    public SecurityFilterChain mockSecurityFilterChain(
        HttpSecurity http,
        SecurityErrorWriter errorWriter
    ) throws Exception {
        HttpSessionCsrfTokenRepository csrfTokenRepository =
            new HttpSessionCsrfTokenRepository();
        csrfTokenRepository.setHeaderName("X-CSRF-TOKEN");

        http
            .csrf(csrf ->
                csrf.csrfTokenRepository(csrfTokenRepository)
            )
            .authorizeHttpRequests(authorize -> authorize
                .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                .anyRequest().permitAll()
            )
            .formLogin(form -> form.disable())
            .httpBasic(basic -> basic.disable())
            .logout(logout -> logout.disable())
            .requestCache(cache -> cache.disable())
            .sessionManagement(session -> session.sessionCreationPolicy(
                SessionCreationPolicy.IF_REQUIRED
            ))
            .exceptionHandling(errors -> errors
                .authenticationEntryPoint(
                    (request, response, ex) ->
                        errorWriter.writeUnauthorized(
                            request,
                            response,
                            ex
                        )
                )
                .accessDeniedHandler(
                    (request, response, ex) ->
                        errorWriter.writeForbidden(
                            request,
                            response,
                            ex
                        )
                )
            );

        return http.build();
    }
}
