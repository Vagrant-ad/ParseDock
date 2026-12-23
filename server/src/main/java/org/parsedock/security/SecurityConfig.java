package org.parsedock.security;

import jakarta.servlet.DispatcherType;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.ProviderManager;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;

@Configuration
@EnableWebSecurity
@Profile("!mock")
public class SecurityConfig {

    @Bean
    public HttpSessionCsrfTokenRepository csrfTokenRepository() {
        HttpSessionCsrfTokenRepository repository =
            new HttpSessionCsrfTokenRepository();
        repository.setHeaderName("X-CSRF-TOKEN");
        return repository;
    }

    @Bean
    public SecurityContextRepository securityContextRepository() {
        return new HttpSessionSecurityContextRepository();
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    public AuthenticationManager authenticationManager(
        UserDetailsService userDetailsService,
        PasswordEncoder passwordEncoder
    ) {
        DaoAuthenticationProvider provider =
            new DaoAuthenticationProvider(userDetailsService);
        provider.setPasswordEncoder(passwordEncoder);
        return new ProviderManager(provider);
    }

    @Bean
    public SecurityFilterChain securityFilterChain(
        HttpSecurity http,
        SecurityErrorWriter errorWriter,
        HttpSessionCsrfTokenRepository csrfTokenRepository,
        SecurityContextRepository securityContextRepository
    ) throws Exception {
        http
            .csrf(csrf ->
                csrf.csrfTokenRepository(csrfTokenRepository)
            )
            .securityContext(context ->
                context.securityContextRepository(
                    securityContextRepository
                )
            )
            .authorizeHttpRequests(authorize -> authorize
                .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                .requestMatchers(
                    HttpMethod.GET,
                    "/v1/health",
                    "/v1/csrf"
                ).permitAll()
                .requestMatchers(
                    HttpMethod.POST,
                    "/v1/register",
                    "/v1/login"
                ).permitAll()
                .requestMatchers("/v1/users/**").hasRole("ADMIN")
                .requestMatchers(
                    HttpMethod.GET,
                    "/v1/runtime"
                ).hasRole("ADMIN")
                .requestMatchers(
                    HttpMethod.POST,
                    "/v1/policies"
                ).hasRole("ADMIN")
                .requestMatchers("/v1/eval/**").hasRole("ADMIN")
                .anyRequest().authenticated()
            )
            .formLogin(form -> form.disable())
            .httpBasic(basic ->
                basic.disable()
            )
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
